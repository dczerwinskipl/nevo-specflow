---
id: design-system.principles.information-row-hierarchy
type: engineering
title: Information row hierarchy
status: current
scope: nevo-ui
areas:
  - ui
tags:
  - list
  - rows
  - hierarchy
  - scanning
  - interaction
read_when:
  - designing or implementing repeated informational or operational rows
  - deciding whether a repeated item needs a different row treatment
  - reviewing consistency between repeated items of different entity types
summary: >
  Row-specific semantic and interaction rules for repeated information: apply the canonical
  information roles consistently, keep utility/trailing affordances recognizable, and do not invent
  a new row grammar solely because the entity type changes.
related:
  - design-system.principles.information-hierarchy
  - design-system.principles.ui-ux-guidelines
  - design-system.principles.layout-and-containment
  - design-system.principles.system-boundary
---

# Information row hierarchy

## Purpose

Repeated informational and operational items should preserve the design system's semantic information
roles and interaction language even when they represent different product entities.

This document is **row-specific**. Canonical typography/emphasis roles are owned by
`design-system.principles.information-hierarchy`. Concrete row/list geometry, scan columns, utility
gutters, track sizing, spacing, separators/containment, and responsive collapse are owned by
`design-system.principles.layout-and-containment`.

The row-specific rule is:

> **Semantic specialization does not imply a new row grammar.**

A Task, Session, Specification, file, integration, setting, or search result may expose different
facts and actions. That difference does not by itself justify different information roles or a
different interaction language.

## Row roles

A repeated row may contain:

- optional utility affordance;
- product facts mapped to the canonical primary/secondary/supporting roles;
- optional semantic supporting information;
- optional trailing affordance.

Do not invent row-local typography roles. Product facts use the canonical information hierarchy.

### Utility affordance

Utility affordances include selection, disclosure, drag handles, or another collection-owned control.

This document owns only the semantic responsibility of that slot. Concrete gutter width, alignment,
and whether the collection reserves the track are layout concerns.

### Trailing affordance

Trailing affordances are bounded actions or compact controls secondary to the row's primary
information.

They use established action/navigation components and remain distinguishable from ordinary
information text.

## Interaction language

Interactive sibling rows should use one coherent interaction language unless their actual interaction
semantics differ.

Selection, navigation, disclosure, and contextual actions should remain recognizable across
comparable collections. A different entity type is not a reason to redefine clickability,
hover/focus/selection meaning, or nested-action behavior.

Concrete radius, focus geometry, cursor/surface treatment, hit areas, and row containment are owned by
layout/component implementation guidance.

The primary row target and nested actions still follow valid interactive-DOM rules. A visually unified
row does not justify invalid nested links/buttons.

## Interaction grammar

One grammar for everything clickable, so the same shape always means the same thing. Do not add an
interactive element where plain presentation of information is enough.

1. **A clickable row or card is clickable as a whole.** The title is the primary link, stretched
   over the row (or the whole row is the link); hover and focus-visible tint the whole row.
   - **With a mouse, outside the phone layout, it carries no trailing arrow**: the hover state, the
     pointer and the link text already say that it opens.
   - **In the stacked (phone) layout, and on touch devices of any width (`hover: none`), tablets
     included, a row that opens another page ends with a chevron**, because touch has no hover and
     no pointer to say so. A narrow desktop window has the phone layout, so it shows the chevron
     too; a narrow pane beside another one is not the phone layout.
   - The chevron is small, points right, uses `content-muted` and is hidden from assistive
     technology. It is part of the row's link, not a control of its own. Every row of the list that
     opens another page has it, and no other row does: not a row that opens nothing, one that only
     contains a link, or one that unfolds in place.
   - In a row that also has an actions menu ("...") both stay. The chevron ends the link, and the
     menu keeps its own button after it, at the edge of the row.
2. **A chevron at the leading edge means a disclosure**: expanding or collapsing hidden content
   (Technical details, a group of rows, a tree node, "Show all"). It turns, right when closed and
   down when open: `Collapsible`, the group headers and the documents tree all follow this. A
   disclosure chevron is never on the right of a header, and a menu or select keeps its own
   trailing caret.
3. **Information that is not a control is not collapsible.** A panel that only reports state
   (for example Background operations) is always open when it has something to show; do not add a
   collapse control to it.
4. **A row actions menu ("...") exists only for real contextual actions.** Disabled "not available
   yet" entries and a copy of the row's primary action are not actions: leave the menu out until
   there is something to do.
5. **A secondary control inside a row** (hide, remove) is a separate, named button beside the row
   target, never nested in it, and only for a real action.
6. **Containment: one level.** A group is one bordered or surfaced container with plain rows
   separated by dividers; rows inside a container have no border, background or radius of their own
   (see `design-system.principles.layout-and-containment`).

## Collection consistency

Comparable collections should preserve one recognizable semantic grammar:

- product facts keep the information roles defined by
  `design-system.principles.information-hierarchy`;
- utility/trailing affordances keep recognizable responsibilities;
- state changes alter content and semantic emphasis without inventing a new information hierarchy;
- missing optional facts disappear rather than causing unrelated facts to change semantic role;
- a different entity type does not create a new row treatment by default.

Different entity types MAY share this row grammar without sharing one generic implementation
component. Reuse of semantic grammar does not require a `GenericRow<T>` abstraction.

## Status and attention on a row

A status on a row is always **mark + label**: one registry glyph (or the `StatusIndicator` dot)
chosen by the presented status, never by the surface (the glyph table is under "Status glyphs" in
`design-system.implementation.react.component-guidelines`). The tone is the mark's: the label stays
`content-secondary`, except that danger and attention labels take their tone (a cancelled label is
muted). Tones keep their meaning: **info** only for work that is running, **success** only for a
finished result, **attention** only when a person has to act now, **danger** only for a failure or
broken state; everything else is neutral.

Requires attention is an **overlay**, not a status: the row keeps its status, and the attention line
("Requires attention · <reason>", `triangle-alert`, or `circle-alert` in danger for broken files) is
added for it. The product never derives attention from a status (On hold alone is neutral); the
attention line renders what the domain reports. A product keeps one owner for its status
presentation and one for its attention wording, so every surface agrees.

## Surface and responsive behavior

Containment, divider ownership, scan geometry, row rhythm, optional track reservation, and responsive
column collapse are governed by `design-system.principles.layout-and-containment`.

This document adds one semantic constraint: stronger containment or a different responsive
presentation must not silently change which information is primary, secondary, supporting, or an
action.

## When a different row grammar is justified

A materially different row grammar is justified only by a user-facing semantic or interaction
difference, for example:

- the object is operated on as a truly independent contained unit;
- heterogeneous media/structure means the user is no longer scanning a normal information row;
- the interaction model is materially different from select/navigate/inspect;
- the owning UX contract intentionally promotes the object to an exceptional summary/attention
  surface.

Entity identity, implementation ownership, different DTO shape, or different feature folder are not
reasons.

When a new grammar is required, the owning UX/design-system contract states the user-facing reason
rather than leaving the deviation as incidental JSX/CSS.

## Review checklist

Before accepting a repeated item treatment, verify:

1. Are product facts mapped to canonical information roles rather than row-local typography?
2. Do comparable entities preserve the same information and interaction language?
3. Are utility/trailing affordances semantically consistent with sibling collections?
4. Does state change meaning without inventing a new row hierarchy?
5. If the row grammar differs materially, is the user-facing reason documented?
   Does every clickable row follow the interaction grammar (whole-row target; in the phone
   layout and on touch devices a trailing chevron on every row that opens another page and on no
   other row, elsewhere none; a leading chevron only for a real disclosure; no empty actions menu)?
6. Are geometry, tracks, spacing, containment, separators, and responsive behavior delegated to
   `design-system.principles.layout-and-containment`?
