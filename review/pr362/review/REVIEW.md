# Independent review: shared agent start configuration #288

Reviewed source HEAD: `6ec07d66529eda4260faf8f2e29a0878f6e00ec8` against `origin/main` at `231d8a7a48490000ce1087a26c19107df92f5c02`.
Reviewer: separate reviewer invocation; no production edits.

## Outcomes

- Code / contract review: **pass**, no material findings.
- Actual rendered implementation conformity: **pass**, no material visual or interaction finding in the scoped shared component.
- Pristine independent first-read UX gate: **not claimed**. This invocation inherited the accepted direction and examined source/contracts before the parent requested browser review. These are independent, contract-informed visual observations, not a blind first-read. A new-context first-read remains unavailable due the reported agent thread limit; this report cannot substitute for that specific gate.
- Full Create composition #228: **not accepted by this review**. Existing column order/scroll density is deliberately outside this implementation; its next design needs separate owner approval.
- Full automated Storybook corpus / required CI: left to coordinator's Linux/CI validation, not counted as passed here.

## Source evidence

`AgentConfiguration` owns the real provider cards and paired Model/Effort composition. `SessionStartForm` uses it for New Session and `AgentSession` uses it for Create and Run; this is production reuse, not three fixture lookalikes. Capability-filtered start catalogue controls offered models and efforts. Separate edit intents keep entry-specific reset and preservation policies in the callers.

New Session still starts with no selected model, maps omitted effort back to its provider-default sentinel and delegates provider/model changes to the existing choice policies. Create/Run keep first-model provider changes and preserve explicit effort only when offered by the new model. Runtime-owned versus editable work mode remain distinct. Continued Session / ADR 0030 selection code from main is preserved.

The limit-window selection policy, 70/90 tiers and fetch/admission owners are unchanged. Alignment uses the existing selected windows, common duration slots, no zero-valued observed usage for missing windows, and collection-wide metadata composition. The layout hook only synchronizes external DOM/font geometry; derived provider/limit choices stay in render. Observer and animation-frame cleanup and the late font-ready guard are present. No backend/Engine/provider contract change is included.

ChoiceTile removal covers both the check glyph and its reserved track. Native checked/disabled/blocked semantics, accessible title and description wiring and existing surface/focus recipe remain. Other consumers are workspace place and legacy provider choices; their content uses the remaining flexible content track.

Outdated comments found during the first pass were cleaned by the implementer in the reviewed checkpoint. No source changes were made by the reviewer.

## Actual render review

Commands run on host against current Storybook at port 6022:

- `node .local/review-288/independent-render.mjs`: **passed**, 18 viewport captures of actual Create with agent, New Session and Run with agent. Dark/light at 1440×900, 390×844, 844×390. `renders.json` records no horizontal document overflow and no page errors.
- `node .local/review-288/independent-interact.mjs`: **passed**, six realistic interaction paths across all three entry screens in both themes. Create and New Session at 390×844; Run at 844×390. Results in `interactions.json`.
- `node .local/review-288/independent-edges.mjs`: **passed**, eight edge captures: unavailable provider and uneven quota durations / long model-group captions / absent reset time, in both themes at desktop and mobile. `edge-layout.json` records no horizontal overflow.
- `git diff --check origin/main...cf6dc6343`: **passed**.

The first interaction probe failed because the reviewer incorrectly assumed the first Antigravity fixture model was Gemini 1 Fast; the real catalogue starts with Gemini 1 Pro, and New Session deliberately leaves a new provider's model unselected. The probe was corrected to assert the actual distinct entry contracts and all six paths then passed. This was not a production failure.

Viewed actual screenshots, rather than relying solely on geometry:

- All 18 contextual renders listed in `renders.json`.
- Representative open menus: `run-dark-model-open.png`, `run-light-effort-open.png`, `session-light-model-open.png`, `create-dark-long-model-open.png`.
- `run-dark-footer-short.png` after actual model/effort/provider interaction.
- Edge renders `uneven-quota-windows-dark-1440.png`, `uneven-quota-windows-light-390.png`, `unavailable-light-1440.png`, `unavailable-dark-390.png`.

Visual observations:

- Provider logo is centred on the whole title/status header, including the two-line desktop header. On mobile status occupies the content's right edge with no leftover selection gutter.
- Corresponding quota labels, percentages and bars align across side-by-side cards. Long group captions move the entire set's metadata below captions; missing reset times add no separate reset row. A missing duration says no reading and does not display a measured zero or borrow another provider's group name.
- Normal quota bars and percentage text are quiet; danger/attention bars retain their meaning without competing colored values. Brand marks remain recognizable. Selection is clear through the existing surface and border.
- Model and Effort share material, typography and compact trigger treatment; chosen values are more prominent than their labels. Open menus are readable over the intended Glass backdrop, not made opaque by a local override.
- Existing Create two-column composition remains visibly dense/uneven, especially in landscape, and still needs its separate #228 design. This is not a new layout regression or acceptance of that composition.
- Run uses the same component without limits in this real fixture. Its short-screen body scrolls and retains a reachable footer. Controls are not permanently clipped; opening a menu scrolls the actual body to its trigger, Escape closes only the menu and returns focus. Cancel remained at y317–353 within the 390px workspace.

Interaction evidence includes no visible search field, 13-item model list with keyboard typeahead to Gemini 4, explicit effort choice, provider-default reset, separate effort reachability, closing menus on selection, Escape focus return and an intact surrounding dialog. Tests did not invoke the paid provider or start a real workflow.

## Verification boundaries

The implementer reports UI typecheck and package lint passed and six focused unit files passed 51/51. Those commands were not redundantly rerun by this reviewer; the coordinator should link their actual results. Full Storybook accessibility/corpus tests and CI remain separate, required evidence. This review does not certify live provider integration or the as-yet-unapproved complete Create layout.

## Final checkpoint addendum

Reviewed the complete diff from cf6dc6343 to 6ec07d665. It changes only the Storybook play query for the open model menu to the actual native accessible name inherited from its trigger (Wybrany model: Gemini 2 Pro). No production source, fixture composition or visual behavior changes. No new finding; code and rendered-conformity outcomes remain pass at final HEAD. The existing actual render and interaction evidence remains applicable. The coordinator reports the single changed Storybook case passed 1/1; this reviewer inspected the delta and did not rerun it. Full CI is still tracked by the coordinator in PR #362. The pristine first-read limitation above is unchanged.

Command: git diff --check cf6dc6343..6ec07d665 — passed.

