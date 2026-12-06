# Independent first visual read

Recorded before author rationale, component source, profile or design-system documentation. Evidence: first-dark.png and first-light.png, paired standalone, 1100×800.

The provider row immediately reads as three coherent choices. Logos, names, status, quota labels/bars and percentages align; selection is unambiguous through both blue border and check. Light and dark preserve the same hierarchy.

The visual balance is not yet convincing as a finished configuration group. The tall cards dominate while the actual current Model/Effort choices are tiny text controls, detached by roughly 50 px beneath the cards. The left model choice is recognizable as a model name but has no explicit Model label; this feels closer to a secondary footer than a required before-start decision. The controls are appropriately compact rather than generic stretched fields, but their discoverability and grouping with the selected provider need scrutiny in the hosts.

Card interiors show broad blank bands between status, first quota and second quota. Reserving rows clearly gives reliable comparison, but this particular standalone composition feels over-spaced. This is a refinement concern to reconcile against existing approved card language, not grounds for replacing cards.

No unavailable provider or open selector is visible. No conclusions yet about overflow, mobile, hosts, material consistency, actual interaction or final acceptance.

## Resumed independent visual review — root iteration, 2026-12-06

Owner's explicit changes form current scope. Reviewed overwritten craft screenshots, without reading new implementation source. Desktop dark paired closed/open; desktop light combined open; 390 dark paired closed unavailable; 390 light combined open unavailable.

Provider headers are materially better balanced: identity and status share one reading band, while logos retain their distinct brands. Neutral normal bars/percentages reduce noise and let warning/danger express state. Compact card density no longer reserves arbitrary reset footers. Inline clock + reset + percentage reads as one quota cluster. Selected border/check remains clear; unavailable reason is now visible inside the affected card with named correction action below. Both selectors share quiet composer language, explicit current-value identities and coherent open panel material.

Finding V1 (implementation, medium, no owner input): combined390 open clips ordinary default option to 'Domyślny dosta…'. A routine selectable option should be readable on touch. Expected: full wrapping label, or a truthful shorter default label in this already-labelled effort group. Evidence: craft-combined-390-light-open.png.

Live interaction: Create paired in native Chrome; opened model menu, End+Enter selected Haiku; closed trigger visibly updated and retained keyboard focus ring. Session combined: selected Claude Sonnet then high; menu stays open for model selection and closes for effort, closed value updates.

Finding V2 (story-host behavior, medium, no owner input): Session still shows disabled start and 'Wybierz model.' after Sonnet/high was visibly chosen. Expected: host readiness must follow the actual shared choice. This finding concerns reviewable mock flow, not production behavior. Root notified; no start action pressed.

Still pending: all six host+variant closed/open evidence, both themes, short844 and uneven/missing quota cases, 13-model menu readability and final recheck. No passing outcome claimed.
