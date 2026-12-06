---
id: ideas.specflow-ui.agent-configuration-288
type: product
title: Shared agent configuration proposal for 288
status: draft
scope: specflow
areas: [ui, ai]
read_when:
  - reviewing the shared agent configuration and model-effort alternatives for issue 288
summary: >-
  Unaccepted shared agent configuration proposal using existing provider cards, compact composer
  controls and two bounded model-effort alternatives in Create, New Session and Run with agent.
related:
  - product.specflow.ui.full-session
  - product.specflow.specification-creation
  - product.specflow.ui.create-archetypes
  - product.specflow.ui.interaction-model
  - design-system.implementation.theming
  - design-system.principles.information-hierarchy
---

# Shared agent configuration: proposal for review

**Unaccepted design evidence, not a production implementation contract.** The current owning
contracts linked above remain authoritative. The agent configuration and Model/Effort alternatives
remain story-only. One separate, explicitly owner-approved production exception removes the selected
check glyph from the existing shared ChoiceTile, as recorded below. No provider admission rule,
Engine operation, model catalogue or limit-fetching mechanism is changed.

## Owner decision and scope

The owner rejected both earlier full Create composition alternatives A/B. The earlier recommendation
of A is revoked. Neither alternative is selected, approved or a starting point for implementation.
The historical prototype on `design/create-flow-228-288` is rejected evidence only. The full Create
Specification layout remains deferred until the shared agent configuration is reviewed.

The active scope is one reusable agent configuration, first in Storybook and then demonstrated by
the **same visual component** in three host contexts: Create with agent, New Session and Run with
agent. Compare two Model/Effort alternatives without replacing provider cards, their logos, selected
state or availability treatment, apart from the explicit check-glyph decision below. Do not redesign
archetypes, documents, workspace cards or the surrounding Create flow during this step.

The owner subsequently requested: “Usuń ptaszki z kart które zaznaczamy… select jasny podświetleniem”.
This is a specific approved visual change to the shared ChoiceTile used by provider and workspace
cards: remove the visible selected check glyph; retain native checked semantics, selected fill and
border and keyboard focus treatment. The trailing placeholder and its grid column are removed,
so the status can use the full content width. Selection is shown through the
existing card highlight. This small shared production change does not constitute approval of either
Model/Effort alternative or the full Create layout, and it must not be reported as production-zero.

The three host stories are composition evidence. They retain the existing shell/dialog patterns and
reuse existing archetype/workspace components where visible; they are not production integration or
approval of their complete page layouts.

## First scan and grouping

The user should be able to answer these questions in one local group:

1. Which provider will execute the work? Its actual logo and name remain recognizable; the selected card is identified by its highlight.
2. Can that provider start, and what limits are known? Readiness sits with its name; quota windows
   remain associated with their account/model group, including reset/staleness information.
3. Which model and effort are selected? Both values remain visible in compact, related controls.
4. Which work mode applies? Editable in New Session; informational for the other launch contexts.

Provider cards remain the primary choice surface. Model/Effort sit immediately below, not in a
remote column or a detached field panel. No empty all-ready availability paragraph separates them.
Unavailable reasons and diagnosis remain readable; a disabled provider's visual fading must not
hide the explanation that matters for the decision.

## Existing behavior: same visual pattern does not mean identical defaults

| Concern                | Create with agent                                               | New Session                                                                      | Run with agent                                                             |
| ---------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Current shared pieces  | AgentSession → AgentPicker + ModelEffortPicker                  | AgentPicker + AgentSettings fields                                               | AgentSession → AgentPicker + ModelEffortPicker                             |
| Initial provider/model | First startable provider and first raw model                    | First available provider; model deliberately empty                               | Role launch and applicable carried settings                                |
| Initial effort         | Omitted: provider default                                       | Explicit provider-default sentinel                                               | Role effort or eligible carried effort for the same subject/provider/model |
| Provider change        | First model, omitted effort                                     | Empty model, Default effort, catalogue work mode                                 | First model, omitted effort                                                |
| Model change           | Retain effort only if still offered; otherwise provider default | Reset effort to Default; keep supported work mode, otherwise its actual fallback | Retain effort only if still offered; otherwise provider default            |
| Work mode              | Runtime workModeFor information                                 | Actual editable work-mode field                                                  | Runtime launch information; reused Session retains its own mode            |

The compact Session composer already uses the same ModelEffortPicker as Create/Run. It provides the
existing ghost Button and Menu recipe that both candidate variants reuse. The composer does not
choose a provider for an existing Session. This proposal does not add that capability.

The provider catalogue remains the source of model/effort capabilities. A provider with no model
override shows the provider-default fact; a model without effort support cannot be given invented
effort choices. Default means the provider's own behavior, not the first listed effort. Catalogue
ordering and entry-specific initialization must not be silently unified by extracting the visual UI.

## Provider header and limits composition

Reuse the actual ChoiceTile/ChoiceTileGroup surface, SessionProviderIcon, status glyph/text. The card has two icon/content tracks and no empty trailing column. The owner-approved check-glyph removal above applies to the shared card. The proposed header places status beside the name when the entire header has
room. At constrained widths the **whole header** uses two rows. It must not squeeze the name/logo or
allow each card to choose unrelated alignment because one status is longer.

Limits are one comparison grid, not independently wrapping facts:

- Match corresponding slots by window duration (`windowSeconds`), never by each provider's array
  index. A provider with only a seven-day reading must not look like it has a five-hour reading.
- Keep the selected window's real model-group name. The existing selection rule shows the most-used
  window per duration, not a filtered quota for the currently chosen model; group names can differ
  between durations.
- Reset and percentage form one non-wrapping metadata cluster. Keep it inline with the caption when
  the group has room; otherwise the **entire limit set** puts metadata on its own row. The fit decision
  considers intrinsic caption width (using the actual font metrics) and non-wrapping metadata width
  for every row. If any row cannot fit, the whole collection uses the fallback; a long dated reset
  must not squeeze its caption into several accidental lines.
- Long captions share a measured maximum caption height per duration across the comparison. The
  Storybook proposal uses a local ResizeObserver and font readiness to maintain the common row,
  instead of reserving arbitrary large blank caption bands everywhere.
- An absent reading is labeled as absent, never rendered as 0%. Its empty bar slot preserves
  correspondence without implying a quota value. Unknown, unsupported and unauthorized telemetry
  remain distinct source states; they must not be collapsed into a claim that the provider is down.
- Remove the permanent reset footer. A missing reset does not create an extra empty line underneath
  every bar. A known future reset remains visible from the existing near-limit threshold.

The candidate is quieter through presentation, not through changed thresholds: ordinary bars use
an existing neutral content role, attention/danger bars keep existing semantic limit fills, and
percentages use neutral text instead of repeating each bar's warning color. No palette, material,
opacity, blur or shared token is retuned. This mapping is a proposed presentation decision pending
visual acceptance; it is not a change to the production limit-presentation contract.

Preserve existing quota semantics: 70% attention and 90% danger; quota exhaustion is informational
and does **not** disable a ready provider. Readiness and project admission are separate owners.
Preserve staleness as well: one mark for an entirely stale set, otherwise a mark on each affected
window. A passed reset is not advertised as a future renewal.

## Two Model/Effort alternatives

### Paired compact menus

Two related ghost controls show explicit Model and Effort labels with current values. Each uses the
same typography, chevron, hover, pressed, focus and disabled recipe as the compact composer. Widths
follow their content within a purposeful maximum; they are not two stretched form fields.

Model opens a bounded scrolling menu. Effort opens its own short menu, so it remains reachable
without traversing a long model list. Selecting a model applies immediately and closes that menu;
selecting effort applies immediately. Unsupported effort remains visibly Default and non-selectable.

### Combined compact menu

One ghost trigger shows both labeled values. Its single panel has distinct Model and Effort regions;
only the model list scrolls. Effort is alongside the list, never after all model rows. Choosing a
model applies immediately and keeps the panel open to refine effort; choosing effort closes it.
No extra confirmation step is required to apply the model.

Both candidates use native MenuRadioItem keyboard navigation and typeahead. The owner explicitly
removed the mandatory visible search field for the six/thirteen-model examples; opening a menu
must not move focus into a text input or intercept typing away from native menu navigation.
Duplicate model titles keep a visible model-id discriminator. Model lists are bounded against short
viewports; full selected values and capability/default meaning remain readable. Escape dismisses
and returns focus to the trigger. Coarse-pointer controls/rows use the existing touch-size token
geometry rather than reducing targets to achieve density.

## Ownership and implementation seam

| Region        | Existing owner reused                                                                    | Proposed local change / future seam                                                            |
| ------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Provider card | ChoiceTile/ChoiceTileGroup, provider mark, status vocabulary, highlighted selected state | Shared header composition with responsive name/status placement                                |
| Limits        | selectLimitWindows, reset formatting, semantic fill helpers, StaleMark, Progress         | Whole-set geometry, corresponding duration slots and common caption measurements               |
| Model/Effort  | Composer ghost Button + Menu + MenuRadioItem recipes                                     | Paired versus combined bounded arrangement; owner selection pending                            |
| Work mode     | New Session field and Runtime launch rules                                               | Preserve host-specific interactivity; no new mode policy                                       |
| Availability  | Current provider readiness and diagnosis patterns                                        | Predictable explanation area associated with the unavailable provider; no admission workaround |
| Host          | Existing Create shell, New Session composition, Run dialog                               | Same imported story-only configuration, no production replacement yet                          |

Apart from the explicitly requested shared check-glyph removal, the prototype has a shared
story-only component, not three independently styled copies. Production extraction must keep policy in the current owners and preserve validation, focus, pending/disabled
states and provider admission. The local measurement demonstration is not permission to add a
global observer, new loading system or arbitrary CSS/material overrides.

## Acceptance evidence and remaining limits

Use a small curated package: the shared component in light/dark, paired and combined closed/open in
all three actual host compositions, representative mobile/short-height states, and a separate
unavailable-provider case. The uneven-telemetry fixture removes Claude's five-hour reading and its
seven-day reset, and adds a long Antigravity group label with a dated reset. It tests unequal counts,
missing reset metadata and caption alignment rather than hiding the hard third-provider case.

Review must judge visual craft, hierarchy, material consistency, common header/bar baselines,
percentage/reset stability and the relationship between cards and controls. Passing a geometry or
accessibility assertion alone is insufficient. Independent visual review and owner visual approval
are separate; **no final review PASS or owner acceptance is asserted by this draft**.

These mocks do not execute Create/Run, fetch live provider snapshots or prove production lifecycle
behavior. Real refresh races, selected-provider unavailability, model removal, validation, work-mode
fallbacks, carried effort, route restoration, admission and Engine safety still require integration
verification after a variant is accepted. Static fixture success must not be reported as full CI.

Remaining owner choice: paired versus combined Model/Effort and acceptance of the shared header and
limit presentation. After acceptance, promote the chosen behavior into the current owning product
contracts and plan the smallest independently reviewable implementation. Keep #228 open. No new
issue, production PR, merge or full Create redesign is authorized by this proposal alone.
