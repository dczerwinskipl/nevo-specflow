# Extend the held-out questions and stop quoting `zzzqqq` in `docs/`

## Goal

The held-out set used to check the default floor is extended and committed before any value is
chosen. `zzzqqq` is no longer a word of `docs/`, so it can be measured as nonsense.

Design: `decisions.md` D9 (owner). Requirements: `overview.md`, Goal 3 and Acceptance 1 and 4;
`backend.md`, `tools/docs` > Question sets.

## Scope

- `tools/docs/eval/questions-holdout.yaml`: new questions in the existing format and classes:
  - more `partial` words, both kinds: some that start a word of `docs/`, and some that start none
    (another language);
  - more `typo` questions;
  - more near-domain questions without an answer (`expected: []`);
  - a new section of hand-written `random` strings that includes `zzzqqq`.
- Keep the file's rules: it is never tuned on, and its query words are not copied into `docs/`.
  Update the header to say that this extension was written before the recalibration.
- Write the questions from the documentation alone, without running the eval or looking at
  results on them.
- `docs/product/specflow/ui/documentation-reader-search.md`, Semantic-only matches: replace the
  literal `zzzqqq` with a description ("a query that matches nothing, such as a random string").
  Change only that wording here. The final documentation Task rewrites the paragraph for the floor.
  No other page under `docs/` quotes `zzzqqq`.

Out of scope: eval code, `questions.yaml` (it stays the tuning set), running the calibration.

## Done when

- `rg zzzqqq docs/` finds nothing.
- The extended file loads in `pnpm docs:eval --questions tools/docs/eval/questions-holdout.yaml`
  (or in the eval-questions parser test) without validation errors. Every `expected` id exists
  (`nevo-specflow docs get <id>`).
- `nevo-specflow docs check` passes.
- The change is committed on its own commit, before the calibration Task chooses a value. The
  calibration report names that commit.
