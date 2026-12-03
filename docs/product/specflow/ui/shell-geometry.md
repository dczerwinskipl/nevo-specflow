---
id: product.specflow.ui.shell-geometry
type: product
title: SpecFlow screen geometry contract map
status: current
read_when:
  - locating the geometry owner for Specifications, Create, Overview or Full Session
  - changing the Focused frame or a screen's workspace sizing
summary: >-
  Current geometry owners for the Focused frame, Create, Specification Overview, document
  workspaces and Session inspectors; historical alternatives are separate audit evidence.
related:
  - design-system.principles.layout-and-containment
  - design-system.implementation.react.secondary-navigation
  - product.specflow.specification-creation
  - product.specflow.ui.interaction-model
  - product.specflow.ui.specification-overview
  - product.specflow.ui.specs-overview
  - product.specflow.ui.full-session
---

# SpecFlow screen geometry contract map

Read the owning contract for the surface being changed. This map defines no alternative sizing
policy and does not reproduce screen or design-system rules.

| Concern                                           | Current owner                                                                                                |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Focused frame and bounded workspace               | [Layout and containment](../../../design-system/principles/layout-and-containment.md#bounded-workspace-rule) |
| Shared fit, split, scroll and inspector mechanics | [Secondary navigation](../../../design-system/implementation/react/secondary-navigation.md)                  |
| Specifications collection tracks                  | [Specifications list](specs-overview.md)                                                                     |
| Create form and workspace choices                 | [Specification creation](../specification-creation.md)                                                       |
| Create progress-page frame                        | [Create progress](../specification-create-progress.md#the-progress-page)                                     |
| Overview columns and Activity history             | [Specification Overview](specification-overview.md)                                                          |
| Session conversation and inspectors               | [Full Session](full-session.md)                                                                              |
| Route and Specification context                   | [Interaction model](interaction-model.md)                                                                    |

## Floating controls on mobile (#208)

The floating ☰/⋯ controls on mobile intentionally overlap content while scrolling (about one line).
This is a deliberate owner decision (#208): for a user who scrolls, it is the least irritating way
to keep the screen space. It only looks like a defect on static screenshots, so agents and reviewers
must not report it as an issue or "fix" it: no hiding on scroll, no bands or bars, no padding hacks.
Making the buttons bigger is a possible future change, but it needs a standard layout change and is
not in scope.

## Open owner decision: compact title on scroll

Proposal (review 2026-11-26): one shared `AppWorkspace` mechanism, not one per screen, that
observes the body's page title (`data-page-title`) and, once it has scrolled away, shows a compact
form of it in the application header (the header's identity line, never a new row). It conflicts
with "Identity adds no band or bar" ([Page identity](interaction-model.md#page-identity-and-product-icons))
and with the floating ☰/⋯ of a stacked layout (#208), which keep no header while scrolled, so it
needs the owner's decision before any work. The floating controls' overlap while scrolling is
decided, not open (see [Floating controls on mobile](#floating-controls-on-mobile-208)).

## Historical alternatives

The [November 2026 geometry record](../../../ideas/audits/2026-11-shell-geometry.md) preserves
rejected alternatives and observations as draft audit evidence, not current behavior or an
up-to-date backlog. Session context now comes from the association read; absence of an association
means standalone, not a missing ownership mechanism.
