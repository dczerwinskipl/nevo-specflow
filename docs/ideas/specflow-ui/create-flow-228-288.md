---
id: ideas.specflow-ui.create-flow-228-288
type: product
title: Create Specification composition alternatives for 228 and 288
status: draft
scope: specflow
areas: [ui, workflow]
read_when:
  - reviewing the unaccepted Create Specification composition alternatives for issues 228 and 288
summary: >-
  Unaccepted A/B composition evidence and shared model/effort proposal. Links the existing owning
  creation contracts, records current selector differences and identifies implementation seams.
related:
  - product.specflow.specification-creation
  - product.specflow.ui.create-archetypes
  - product.specflow.ui.interaction-model
  - design-system.implementation.theming
---

# Create Specification: unaccepted alternatives

This is one **unaccepted design proposal**, not an implementation specification or a replacement for
[Specification creation](../../product/specflow/specification-creation.md) and
[Create archetype selection](../../product/specflow/ui/create-archetypes.md). In particular, those
current owners still define the 832 px independent-column production layout. Promote the owner's
selected behavior there only after acceptance. No production module imports the prototype.

## Task and first scan

The owner wants a forward sequence of related decisions, without hidden mandatory fields, unrelated
columns, a wizard, or data/focus/scroll loss. Keep the separate Manual / With agent choice screen.
The supplied owner sketch supports full-width sections with local columns, not a new visual system.

Questions in the first scan:

1. What am I creating? Name and optional multiline Goal (200 / 4000 character limits).
2. What kind of work is this, and which documents will exist? Archetype, catalogue useWhen, required
   and optional documents. Archetype instructions stay in a named disclosure belonging to that choice.
3. Who starts the work? Provider readiness, limits, selected model and effort, Runtime work mode.
   All independent agent controls are available even without an archetype.
4. Where will the work happen, and what is shared? Workspace choice, its actual settings and warnings.
5. Can Create proceed? One pinned reason/action using the existing form semantics after integration.

Model/effort remain visible text; unavailable reasons and consequential warnings are first-scan
information, never generic help. Full branch names remain reachable through existing BranchRef and
option-list behavior on keyboard and touch.

## Observed current composition

Comparable production renders at base `3d6ff8db7` show the duplicate visible New specification
header/body heading. In the 1440 × 900 fixture with no default archetype, the right column begins
with Workspace; choosing an archetype inserts Agent above it (0 → 1 Agent headings) and moves the
workspace. At 844 × 390 the first view contains almost only Name/Goal while the unused horizontal
space remains beside that reading column. These are rendered observations, not inferred problems.
The baseline uses the same no-default catalogue as the proposal, explicitly overriding the separate
demo fixture's default for a comparable project state.

## Actual three-surface inventory

| Concern               | Create with agent                                               | New Session                                                                        | Run with agent                                                              |
| --------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Current composition   | CreateAgentStepSection embeds AgentSession only after archetype | SessionStartForm embeds AgentSettings                                              | AgentSession                                                                |
| Provider presentation | AgentPicker, shared limits/availability                         | AgentPicker, same underlying catalogue conversion                                  | AgentPicker                                                                 |
| Model/effort UI today | Shared managed ModelEffortPicker                                | Separate ModelField / EffortField via localized OptionPicker                       | Same ModelEffortPicker as Create                                            |
| Initialization        | First startable provider, first raw model, omitted effort       | First available provider, deliberate empty model, provider-default effort sentinel | Role launch and eligible carried effort for the same subject/provider/model |
| Provider change today | First model, omitted effort                                     | Empty model, default effort, catalogue work mode                                   | First model, omitted effort                                                 |
| Model change today    | Keep effort only if still offered; otherwise omit               | Reset effort to default; preserve supported work mode                              | Keep effort only if still offered; otherwise omit                           |
| Work mode             | Informational, workModeFor preferences; Runtime owns launch     | Editable WorkModeField                                                             | Informational Runtime launch mode; reuse retains its own mode               |

There is no archetype input in the provider/model/effort catalogue. Archetype determines the workflow
first step and eligibility, not whether independent agent controls can be configured.

The current combined menu puts all model rows before effort and offers no explicit provider-default
effort row. The separate fields already have explicit Default and catalogue capability filtering.
Neither OptionPicker nor Combobox currently exposes a content-size prop. A real 13-model menu can
occupy 271 px in a 277 px short workspace; merely using its viewport clamp does not solve #288.

Quota exhaustion is informational, **not provider admission**. The production AgentTileLimits contract
explicitly keeps a 100% provider selectable. Confirmed unavailable providers remain unselectable and
have reasons. Project concurrency admission is a separate actual blocker. No fetching or admission
mechanism is proposed here.

## Alternative A: sequential sections with local columns

Order: Name/Goal → Archetype/Documents → Agent (With agent only) → Workspace/settings.
Archetype and its documents are two local columns when the container can fit them. Workspace choices
and their existing summaries form another local pair. Provider choices use one compact row when
possible; model and effort sit together immediately below. No independent page-long right column.

A follows the owner's sketch and keeps work purpose ahead of executor. An owner who elects to
configure the agent first can scroll there immediately, without selecting an archetype; the optional
return to archetype is visible in the walkthrough and is a tradeoff of this ordering.

## Alternative B: compact sequence

Order: Name/Goal → Agent (With agent only) → Archetype/Documents → Workspace/settings.
Archetypes use a horizontal row where each option has usable room, with the related document choices
in a local two/three-column grid immediately below. Workspace choices form a row with settings
underneath. It saves height by distributing related choices, not by shrinking typography or targets.

B makes independent agent configuration earlier but makes the executor precede the work shape.
Long catalogue copy remains visible, and the same logical order is kept on narrow screens. No
right-hand filler, wizard, or automatic archetype is introduced.

## Shared selector proposal, common to A and B

The proposed model control opens one bounded Glass Popover with an explicit search field and a
scrollable radio list. Effort remains a separate adjacent field on wide containers and the next field
on narrow containers; it never sits at the bottom of the model list. The story-only demonstration
uses public Popover, TextInput, RadioGroup, Button and existing EffortField. It uses no material,
colour, typography or interaction-target override. The popup budget is at most 45% of viewport height;
the independently scrolling list is at most 28%, with full-size rows. Collision constraints still
apply. The short workspace example is a concrete proposed behavior, not a claim that today's
OptionPicker already supports it.

Search → ArrowDown enters the radio list; arrows select live, Enter or Escape dismisses, and focus
returns to the trigger. Pointer selection dismisses. Search, selection and dismissal send no request.
The full selected name remains readable on the trigger. A provider with no model override shows the
provider-default fact; unsupported effort remains a fact or a disabled Default, never invented values.

The shared selector's presentation should be extracted/adapted at the product agent-settings owner;
the generic bounded-list capability belongs to the design-system interaction owner. The final API
and reusable implementation must be reviewed there. This is an implementation dependency, not
permission to add local CSS overrides or alter Glass recipes. New Session retains its editable work
mode, and entry-specific initialization remains distinct even with one visual model/effort pattern.

## Stability and state decisions proposed for acceptance

- Keep name, multiline goal, workspace settings, selected archetype and its per-archetype optional
  ticks across Back → methods → either method. Focus the destination H1 without moving the retained
  form scroll unexpectedly. The prototype keeps this state locally; route lifecycle remains untested.
- Cache each provider's last valid model/effort within this draft. Returning to it restores that
  choice, or initializes its entry-appropriate default if never visited. This is a deliberate
  proposed change from current Create's provider-switch reset, not an existing invariant.
- Keep an explicit effort on model change when still offered; otherwise use provider default. For
  New Session this would deliberately change today's reset-on-every-model-edit behavior. Its initial
  empty-model policy is unchanged. No list-first effort fallback is proposed.
- Archetype only changes its local documents/instructions/first-step consequence. Its first-step
  sentence is next to that choice so B never requires scrolling upward to discover the consequence.
  Agent controls stay visible for owner-first/no-workflow cases; the actual eligibility explanation
  and Use Manually remain required during integration.
- During a real snapshot refresh keep existing input and layout anchors. If a selected provider
  becomes unavailable, preserve its settings and expose the existing readiness/admission blocker,
  preventing Create as the owning contracts require. A mock's static fixture is not proof of this
  production lifecycle. Backend admission, loading races and #289 integration require regression
  coverage after variant acceptance; no global skeleton system is part of this proposal.

## Component and ownership map

| Region               | Decision / owner                                                             | Implementation boundary                                                                  |
| -------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Frame/header/footer  | Existing AppShell, AppWorkspace and CreateShell; product navigation identity | One visible page title; semantic body H1 and focus retained                              |
| Body Back            | Existing FlowBack                                                            | Same hover/pressed/focus behavior as #297                                                |
| Section composition  | Product-owned ordinary containers and responsive local grids                 | Proposed replacement of current independent columns; accept variant first                |
| Name/Goal            | Existing Field, TextInput, TextArea                                          | Preserve actual limits, multiline, validation and form submit                            |
| Archetype/documents  | Existing RadioGroup, CheckboxField, InlineNote + catalogue copy              | Keep title, filename, type useWhen, required/preselected semantics; actual YAML fixtures |
| Provider/limits      | RadioGroup composition, actual AgentTileLimits/selectLimitWindows            | Compact provider presentation proposed; preserve reasons and info-only quotas            |
| Model/effort         | Proposed bounded composition + existing EffortField                          | Shared selector seam above; catalogue/capabilities/defaults remain owners                |
| Workspace            | Actual NewSummary/MainSummary/ExistingSummary and settings controls          | Local composition only; no new workspace request or branching semantics                  |
| Warnings/full values | Existing workspace summaries and BranchRef                                   | Reuse unchanged                                                                          |

## Review evidence and limits

The review package under `.local/create-flow-228-288` holds a relative-link README, fixed-viewport
screenshots, four real desktop/landscape interaction videos and JSON observation reports. Production
baseline and existing long-menu baseline are distinguished from the proposals. No open-overlay
capture uses fullPage resizing. The matrix covers all nine requested viewports, Manual/With agent,
pre/post archetype, both themes, all workspace modes, long branches, warnings, readiness/limits,
opened model and effort, navigation/container stress, and natural wheel traversal. The zoom stress is a 720 × 450 CSS
viewport at device scale factor 2 (equivalent reduced CSS space for a 1440 × 900 display), not an
automated test of browser UI zoom; actual browser/OS zoom remains an integration check.

This is a deterministic frontend mock. Create is a no-op, not an API/Engine safety test. Production
validation, submission semantics, provider admission, request races, route restoration and native
keyboard/IME behavior need regression verification during implementation. Do not describe the mock
checks as full CI or as production lifecycle coverage.

## Recommendation and acceptance boundary

Recommend **A** as the default decision order, with the same bounded paired model/effort pattern as B.
It follows work purpose → work shape → executor → location, and its related local columns remove
large gaps caused by unrelated page-long columns. B remains a concrete alternative if earlier agent
configuration and a shorter horizontal composition are preferred. Independent review is evidence,
not owner visual approval.

Owner decisions still required: A versus B; the shared bounded model selector; retaining valid
per-provider choices and supported effort across edits. After acceptance, update the current owning
contracts and plan a small composition PR plus a separately reviewable shared-selector PR if needed.
Keep #228 open. No merge, next production slice, global Glass redesign or skeleton system is authorized
by this design proposal alone.
