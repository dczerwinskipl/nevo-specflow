# Independent code review — selected provider card iteration (#288)

Reviewed own production changes in `2de589231..2f412102b` and documentation follow-up `1a6d1c81324aa7283f1d708ccda0e04fce2ace8e`. Incoming main merge `83083295b` was excluded from this focused review. Historical review of 2de remains separate.

## Current outcome

**PASS at final reviewed HEAD `048b81157ebf5f4052dd4467a9c954a7bc57a951`.** The P2 stale regression assertion recorded below was corrected and independently source-reviewed. No unresolved production correctness finding remains. Full final-head CI is pending and is not counted as passed.

Resolved P2, test contract (historical finding at 1a6d1c813): `packages/specflow-ui/src/features/specs/creation/CreateSpecificationScreen.stories.tsx`, `TwoProviders`, currently line 556, still requires both provider cards to share the same top at 1440px. The newly requested contract is always one card per row, and the same play function immediately calls `expectProviderRows`, which requires the second card below the first. These assertions are contradictory. Replace the former desktop top equality with explicit vertical order; retain mobile and overflow assertions. `ThreeProvidersNoOrphan` can also tighten its historical allowed `[1, 3]` top count to exactly 3 and update its old one-row-or-stack comment. No owner decision is needed. Root and implementer were notified during review.

## Production review evidence

- `AgentConfiguration` still supplies the same real ModelEffortControls once; it now passes them to `AgentPicker.selectedConfiguration`. The picker supplies configuration only to the matching selected provider. No settings element or placeholder is rendered for an unselected card. Work mode remains outside cards under its existing per-entry control/information policy.
- `AgentPicker` removes all provider-count/container column choices. `ChoiceTileGroup` receives no column classes, giving one full-width card per row at all widths. Provider catalogue, initialization, edit callbacks, fetch owner, quota selection and admission rules are unchanged by this iteration.
- Compact ChoiceTile now always uses the same noninteractive div frame and native input-bearing label. The conditional settings region is a sibling of the label. Model/Effort buttons and portaled menu content are not nested in a label/button/radio, and the frame has no selection click handler that could turn menu interaction into provider selection or submit.
- The frame has zero padding; its native label owns the visible header/limit padding and spans the content width. This makes its actual padded area a normal label hit target. The selected configuration's padding belongs to the already-selected card and is not a second selection control. No imperative synthetic radio events were introduced.
- Provider keys and the stable compact div/label/input subtree preserve native radio DOM identity when selection changes. Conditional settings do not replace the input or frame. Native focus and arrow behavior remain owned by the radio; supplied new tests explicitly compare old/new DOM identities and retain focus.
- The existing surface recipe is applied to the neutral frame. Its checked/disabled descendant selectors and focus-within recipe still see the native input. The recipe implementation is unchanged; only its composition comment now documents the neutral-frame pattern. No new material, color or check glyph/gutter is introduced.
- The noncompact/default workspace ChoiceTile branch is unchanged by this iteration. Disabled/blocked input wiring, accessible radio title/description and default workspace content remain intact. The optional configuration prop is documented as compact-only and is used only there.
- ModelEffortControls remains unchanged: explicit button type, separate menu actions, bounded menus, typeahead and existing entry-specific edit intents. Moving the component does not add provider/model/effort fallback behavior.
- No new observer/effect mechanism was added. Existing collection geometry observer still synchronizes external DOM measurement, disconnects/cancels pending work on cleanup and uses existing selected limit windows. Selection-driven frame height changes do not change provider/limits source identity.

## Coverage and verification boundaries

New focused `AgentConfiguration.test.tsx` verifies selected-only ownership, named configuration group, controls outside labels, stable provider/frame identity and focus, and editing a model without provider reselection or form submission. The changed keyboard/short viewport Storybook case checks provider order, actual label minimum hit height, menu interaction, native ArrowUp, and a real coordinate click in the label's padding. Those are meaningful checks of the changed boundary.

The stale TwoProviders assertion above was found by source inspection before final CI. No full Windows suite was run by this reviewer. Author reports 54 unit tests in seven files, typecheck, lint, docs318 and the single KeyboardAndShortViewport browser case passed; those reported checks are distinct from this reviewer's own checks. Full required CI remains pending.

Reviewer commands passed:

- `git diff --check 2de589231..2f412102b`
- `git diff --check 83083295b..1a6d1c813`

Separate independent first-read and actual interaction review is recorded in [independent-FIRST-READ.md](independent-FIRST-READ.md). That fresh reviewer reports scoped PASS at the actual current selected-card composition; this code invocation does not claim another blind visual review. Complete Create composition #228 remains outside this acceptance.

## Correction re-review — 441634c91

Independently inspected the complete 1a6d1c813..441634c91 diff: TwoProviders now explicitly requires second.top >= first.bottom at desktop, retaining expectProviderRows, the390px order check and overflow checks. ThreeProvidersNoOrphan now requires exactly three top positions and its comment matches the owner-requested vertical list. The correction restores meaningful regression assertions rather than weakening them. No production delta and no new finding.

Author reports the single changed TwoProviders browser case passed1/1. This reviewer did not repeat the browser case; source delta and git diff --check1a6d1c813..441634c91 passed. Scoped independent code review outcome: PASS. Separate visual-first-read evidence remains applicable to unchanged production code. Required full CI at final HEAD remains pending.


## Final imported-story correction re-review — 048b81157

Independently inspected the complete 441634c91..048b81157 diff. Only SpecificationNow.stories.tsx RunWithAgentFromNext changes: after choosing Claude Sonnet, it waits until the paired model menu is absent and verifies the Run dialog remains visible, rather than issuing Escape after the menu has already closed. The enabled-footer assertion, Run action and Creating session destination assertion remain intact. This is a valid update for the accepted paired-menu behavior, not a weakening of launch coverage. No production source delta and no new finding.

Coordinator reports the prior full UI CI passed 3009 tests and full Storybook passed1522/failed1 on the stale imported-story Escape action. The single corrected browser case then passed1/1 including Creating session. Those are reported author/coordinator results, not tests rerun by this reviewer. The earlier failed corpus is acknowledged and not represented as a passing full run. Fresh final-head CI remains pending. Reviewer command git diff --check441634c91..048b81157 passed. Scoped independent code review remains PASS at048b81157ebf5f4052dd4467a9c954a7bc57a951; unchanged production render evidence remains applicable.

