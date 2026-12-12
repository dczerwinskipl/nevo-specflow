# Independent first-read — selected provider card iteration

Recorded 2026-12-12 before inspecting new source, diff, documentation changes, author rationale or another review. Goal supplied: providers always one per row; Model/Effort on a separate line inside the selected card; no settings/empty slots on unselected cards; preserve existing Glass/colors and per-entry behavior. Selected card intentionally taller.

Fresh actual 6022 views inspected: independent-default-dark-1200.png; independent-default-light-320.png; independent-uneven-dark-390.png.

First scan observations:
- Cards are visibly stacked even on desktop. Selected card outline and fill clearly enclose its provider, limits, and settings; the settings read as belonging to Claude, not as a separate form row between cards.
- Header/name/status is the first visual layer, quiet window labels and bars form the second, and compact Model/Effort is a distinct last line. Current values remain stronger than labels.
- Only selected card contains settings. Other cards finish after their limits with no artificial settings placeholder.
- At 320 the settings wrap into two compact lines inside the same selected surface; at 390 they share a line. No collision with card edge or quota bars.
- Long quota captions in Uneven remain readable, with reset/percentage clustered on a second row. Missing reading is explicit and not shown as zero. No material visual issue apparent in these initial views.
- Wide bars are longer because of the explicitly requested stacked layout; the same clear grouping remains. No request to restore side-by-side cards is inferred.

Remaining required views/interactions: integrations, unavailable/long provider, Run844x390 menu/footer, touch/keyboard and entry policies.

## Reconciled review and outcome

**PASS — scoped common-component iteration**, reviewed as live WIP and confirmed with actual browser probes after the author padding fix; source checkpoint 2f412102b, merged-main checkpoint 83083295b. The old 2de baseline is not the source of this new appearance. No full Create composition proposal is accepted or reviewed by this result.

After recording the initial independent observations, inspected AgentConfiguration/AgentPicker and current Dec12 shared-start documentation. Source and contract agree with actual rendering: always one provider per row, settings appended only inside the selected card below its header/quotas, and work mode remains outside under its own entry policy.

Additional actual images viewed:
- independent-session-light-390.png: selected Codex provider-default readout belongs visibly inside its card, other cards have no settings row.
- independent-create-dark-1200.png: same selected-card hierarchy integrated into existing Create.
- independent-unavailable-light-320.png: muted unavailable provider has no limits/settings placeholders.
- independent-run-dark-320.png and independent-run-light-1200.png: selected provider visibly contains Model/Effort; full-width stack survives both themes/narrow dialog; footer remains usable.
- independent-run-short-model-dark.png, independent-run-short-effort-light.png, independent-run-short-keyboard-dark.png: settled 844x390 menus and focus state. Menus are readable above triggers; bounded body scroll and persistent footer keep actions reachable. Expected Glass is intact.
- independent-long-provider-dark-320.png and light equivalent: long custom provider titles remain contained and full accessible radio names are preserved.

Bounded manual verification on Windows:
- `node .local/review-288/independent-selected-capture.mjs` — passed, fresh actual standalone/default/uneven/unavailable/Create/New Session/Run captures in both themes at1200/320/390. Only listed images actually viewed are visual review evidence; capturing alone is not visual inspection.
- `node .local/review-288/independent-selected-interact.mjs` — passed, both themes at844x390: Model/Effort touch/click leave Claude selected and keep Run dialog; Escape returns Model focus; Codex frame corner padding tap x+3/y+3 selects Codex; header tap and native ArrowUp select provider correctly. Padding fix is confirmed; no unresolved hit-region finding.
- `node .local/review-288/independent-selected-values.mjs` — passed after correcting the probe to respect Haiku's unsupported effort. Actual Haiku selection leaves Claude selected; Effort becomes disabled Default as catalogue requires. Switching back to Sonnet enables effort; choosing low keeps selected Claude and dialog open (no submit). Full accessible long custom provider name checked in both themes. Initial probe incorrectly tried clicking disabled Haiku Effort; this was a probe assumption, corrected rather than treating supported catalogue behavior as a defect.

No material visual or interaction findings remain in this scope. Per-entry initial values observed: Create first Claude/Sonnet/default; Run role preselected Claude/Sonnet/high; New Session fixture's selected Codex provider-default readout retained. Comprehensive initialization/submission policy coverage remains the separate code review/test responsibility; this visual gate does not claim exhaustive policy verification.

Full package tests and full CI were not run by this reviewer on Windows. New CI remains pending and is not counted as passed. No source edits.

Observed final HEAD at report completion: `1a6d1c81324aa7283f1d708ccda0e04fce2ace8e` (advanced while review ran). Root's 83083295b source/main-merge reference above records the shared composition reviewed; final long-name and value probes ran against the current live server. No inference of CI success from HEAD advancement.
