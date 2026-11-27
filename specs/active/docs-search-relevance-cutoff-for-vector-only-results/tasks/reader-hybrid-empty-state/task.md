# Reader: cover the hybrid empty answers

## Goal

The reader's existing empty states are shown to be reached from a **hybrid** answer, the answer
the built-in floor now produces for nonsense. No UI strings, components or layouts change.

Requirements: `ux.md`, Screens and states; `overview.md`, Acceptance 8.

## Scope

In `packages/specflow-ui/src/features/docs`:

- `tree-pane/searchStatusModel.test.ts` covers two cases (some may already exist; then confirm
  they cover the hybrid branch and add only what is missing):
  - a `hybrid` answer with `results: []` and `proposalsLeftOut: 0` gives the no-match state: no
    count, no proposals checkbox, no "No word matches…" line;
  - the same with `proposalsLeftOut > 0` gives the "Only proposals match" state with the checkbox.
- `reader/DocsReader.stories.tsx`: the `zzzqqq` story (today `SearchNoMatches`) answers with
  `mode: hybrid` and empty results. If it uses a lexical answer today, add a hybrid story next
  to it, or switch it to hybrid, so the hybrid empty state can be reviewed without a model. Do
  the same for an only-proposals hybrid answer if no story covers it.

Out of scope: the manual check against a running Runtime with the local model (the calibration
Task does it), and any copy change.

## Done when

- The tests and story play functions pass, and EN and PL strings are unchanged.
- `pnpm` lint, typecheck and test pass for `@nevo/specflow-ui`, including the Storybook tests the
  package runs.
