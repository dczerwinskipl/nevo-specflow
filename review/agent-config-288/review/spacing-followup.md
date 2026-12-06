# Targeted follow-up: spacing after card check removal

**Outcome: pass for this targeted correction. No remaining material finding in the observed scope.**

The earlier review accepted the empty trailing alignment slots after glyph removal. That missed the residual space identified by the owner. This follow-up supersedes that part of the earlier source-check conclusion.

Inspected the ChoiceTile.tsx and ChoiceTile.test.tsx diff against d8cabfe, regenerated desktop1100/mobile390 provider renders, and the refreshed workspace context/card renders.

- Provider status now ends on the same content-right edge as the quota percentages. Selected and unselected cards no longer reserve a phantom check gutter. Logo, name and status are visually balanced vertically; status does not look displaced.
- The selected Claude mobile card and selected Antigravity desktop card remain identifiable by their border/fill. Unavailable Antigravity still keeps its readable status and reason.
- The selected workspace card and its unselected siblings retain coherent icon/content alignment, readable descriptions and selection highlighting. The freed trailing width belongs to content; no trailing placeholder remains visually.
- Source now defines two columns in both compact and default forms, removes the decorative trailing nodes, and changes responsive descriptions/limits to span those two columns. Native checked/name/value, disabled/blocked behavior, guarded selection and shared focus/selected-surface recipe are unchanged. Menu option check marks are unaffected.
- Updated unit assertion checks that no trailing placeholder exists while native selection remains true. Root reports seven unit checks, typecheck, lint and docs checks passed. Reviewer did not rerun them. Root also reports computed two-column grids and 0px status/percentage end and name/status centre differences; those support the independent visual read above.

Evidence: `.local/agent-config-288/craft-paired-1100-dark-closed.png`, `craft-paired-390-dark-closed.png`, plus `.local/agent-config-288/final/spacing-workspace-context.png` and `spacing-workspace-card.png`.

Scope remains the targeted shared-card spacing correction. This is not a new whole-screen review or production agent-configuration integration approval. No source changes were made by reviewer.
