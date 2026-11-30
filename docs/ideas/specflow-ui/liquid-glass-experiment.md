---
id: ideas.specflow-ui.liquid-glass-experiment
type: engineering
title: Liquid Glass appearance and Nevo UI flexibility experiment
status: draft
scope: specflow
areas:
  - ui
tags:
  - design-system
  - liquid-glass
  - theme
  - experiment
read_when:
  - explicitly evaluating Liquid Glass on the existing Nevo UI
  - testing whether a different appearance can be applied without changing component structure
summary: >
  Discardable experiment to test a real Liquid Glass appearance and the flexibility of
  Nevo UI's existing semantic tokens and shared materials, without redesigning SpecFlow.
related:
  - ideas.specflow-ui
  - design-system.principles.system-boundary
  - design-system.implementation.tailwind.styling-guidelines
  - design-system.principles.layout-and-containment
---

# Liquid Glass appearance and Nevo UI flexibility experiment

**Status: unapproved, time-boxed exploration. Not a product requirement, roadmap commitment, or decision to adopt Glass.**

## Hypothesis

The existing Nevo UI can express a convincing, lightweight Liquid Glass appearance through theme
values and reusable material recipes, while preserving actual SpecFlow component structure and
behavior. Test both the aesthetic result and the flexibility of the system independently.
A technically successful token migration with a visually unconvincing Glass result is not a successful
Glass experiment. A visually appealing result achieved through per-screen overrides or structural
redesign does not demonstrate design-system flexibility.

The Northline CRM V12/V13 prototype was only a visual reference. Its styling was aligned with Nevo's
token vocabulary, with appearance definitions isolated from its application-specific layout. The
previous audit was pinned to [59ab79ab](https://github.com/dczerwinskipl/nevo-specflow/tree/59ab79ab5b966fc0dc7bea354b489d4f293823c7).
Reinspect current main before implementing; prototype findings are evidence, not current contracts.
The CRM refactor reported 18/18 pixel-identical before/after Chromium captures and 75/75 functional
checks; those results do not validate Nevo, mobile hardware, Safari or WCAG.

## Scope and guardrails

- Create an isolated disposable worktree/branch based on current main. Record the baseline SHA.
- Do not merge the experiment, change current default appearance, or promote any proposed token
  into authoritative documentation without explicit owner approval.
- Test on real existing Nevo screens/components and interactions, not a new CRM, mock-only
  Storybook screen or a screenshot of a redesign.
- Preserve information architecture, routing, component DOM/layout, shell geometry, breakpoints,
  floating versus docked behavior, navigation, interaction semantics and hit targets. No split
  header conversion, layout variants, new product settings or new color directions.
- Use Neutral Ambient only, light and dark. Keep Nevo's shipped Inter and existing semantic
  typography/spacing/radius contracts; test safe theme overrides rather than blindly copying CRM
  metrics. Do not copy CRM layout, business data, compatibility aliases or application logic.
- Keep existing default values intact. Enable the candidate appearance only through a reversible
  experiment entry point (e.g. development-only theme scope). No permanent theme picker required.
- Prefer shared CSS custom properties/recipes; no screen-specific cosmetic fixes. Any required
  component/material integration change must be minimal, reusable and recorded.
- Do not add speculative tokens; use existing semantic roles first. Do not assume every candidate
  parameter in the reference must become a public token.

## What counts as Liquid Glass

Glass is a material, not just a transparent gray card, blur, a gradient or a decorative border.
Use actual backdrop sampling with controlled tint, restrained directional edge reflections and
subtle edge-local image deformation where supported. Foreground text/icons stay sharp.
The same material is used at rest and during scrolling; no state-dependent padding/fill hacks.
When a contrasting real element passes behind the material, its sampled image should visibly
respond, without muddy smears, illegible labels or double plastic outlines.
Provide CSS blur/solid fallback and reduced-transparency treatment. Verify the supported path is
actually active (not merely a CSS declaration); report unsupported engines honestly.

- Canvas: neutral ambient lighting independent of primary, no geometric wallpaper.
- Data-heavy content: stable, solid or existing semantic surfaces; do not make every card glass.
- Navigation/compact floating controls: thin clear material, independent of geometry or position.
- Menus, popovers, drawers/dialogs/inspectors: appropriate shared glass density for legibility.
- Modal backdrop: separate scrim/blur from panel material; preserve modal focus and blocking.
  Non-modal inspectors must not acquire global dimming, blur or interaction blocking.
- Active navigation: whole-item highlight, not a decorative leading stripe.
- Primary blue remains an interaction accent; restrained purple is AI identity only where already
  semantically appropriate. Status colors remain independent.

## Execution

1. Capture current Nevo baseline with fixed fixture data, viewport, font and scroll positions.
   Inventory tokens, shared recipes, brand generation/runtime precedence, portals and backdrop
   roots. Consult current design-system docs, not only the old audit.
2. Apply reference Neutral Ambient token values in an opt-in scope. Record which values work
   unchanged, which are inappropriate in Nevo, and why. Check that changing brand primary does
   not alter neutral canvas/ambient/material colors. Keep unexercised roles at their current defaults.
3. Add a minimal shared material abstraction if necessary. A docked and floating host can consume
   the same material; the host owns dimensions, position, radius and padding. Reuse shared
   action/overlay recipes. If an optical renderer is needed, make it lifecycle-safe, feature-gated
   and geometry-aware. Do not move or restructure components to make the filter work.
4. Exercise actual product screens (Specifications list/overview, tasks and documents, managed
   session/composer, settings, navigation, menus/popovers, dialog and details/secondary pane where
   present). Use representative desktop, intermediate and mobile widths, portrait and landscape,
   light/dark, initial/sticky/scrolling, keyboard/focus and overlay states. Test mobile keyboard
   behavior or disclose that it was simulated only.
5. Produce paired baseline/candidate screenshots, and a short recording or scroll sequence showing
   real backdrop sampling and refraction on contrasting underlying content. Check contrast, focus,
   readable text, hit areas, scroll performance, layout shifts, stacking/portal behavior and existing
   tests. Compare an enabled/disabled optical filter with other material properties held constant.
   No claim of physical Apple-equivalent optics is needed.
6. Deliver an evidence matrix of screen/component, existing tokens sufficient, shared recipe change,
   hardcoded dependency or structural blocker, fallback and result. List changed files and
   candidate extensions separately. Record any functional/visual regression. Provide independent
   visual/UX review of the composed screens, not just code review.

## Decision gate (explicit owner decision)

- **ACCEPT for further consideration**: convincing Glass in real use in both themes, readable and
  coherent composition, no material functional regressions, and changes substantially confined
  to reusable tokens/recipes. Acceptance is not permission to merge. Promote only approved
  generic improvements in a separate reviewed change.
- **REVISE**: evidence identifies a small, bounded material/DS gap that is worth one focused
  follow-up. Do not iterate indefinitely or turn this into a redesign.
- **DISCARD**: appearance is not compelling (e.g. gray plastic, excessive frosting, generic
  dashboard), performance/readability/compatibility is unacceptable, or success requires
  structural changes/per-screen hacks/too many new abstractions. Close the experimental PR without
  merging and discard the experiment branch/worktree after preserving useful evidence. Keep
  production defaults exactly as they were. A negative result is a valid outcome; there is no
  obligation to ship Glass. Any generally useful DS flexibility improvement may be proposed
  separately on its own merits, not smuggled in via the discarded experiment.

Stop after a bounded first pass and present the results to the owner. Do not autonomously choose
adoption, merge, or expand the scope.

## Reference appearance

[Candidate values and material recipe notes](examples/liquid-glass-experiment/README.md) contain
the transferable CRM reference, not production styles. Reconcile with current Nevo before use.
The exact CRM V13 standalone HTML and its complete runtime source are available in the linked reference directory. Open the preview in a browser and compare its actual light/dark, scrolling and overlay behavior with the Nevo candidate. Do not copy its layout into Nevo. The previous report is historical evidence, not proof of the new experiment.
