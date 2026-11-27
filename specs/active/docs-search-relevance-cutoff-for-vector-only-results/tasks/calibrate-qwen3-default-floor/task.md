# Calibrate the `qwen3-embedding:0.6b` default floor and commit the report

## Goal

Choose the built-in floor for `qwen3-embedding:0.6b` with the Qwen3 query instruction. Prefix
matching is on. Add the floor as the first entry of `BUILT_IN_RELEVANCE_FLOORS`, and commit the
eval report that backs it. Then check the end-to-end acceptance with the local model.

Requirements: `overview.md`, Acceptance 1 to 5 and 8, and Constraints (Calibration discipline);
`backend.md`, Verification > Calibration; `decisions.md`, Open questions.

## Scope

Setup: this repository's `docs/` with a full index, the local `qwen3-embedding:0.6b` endpoint, the
instruction `Instruct: Given a web search query, retrieve relevant passages that answer the
query\nQuery: `, and no `minSimilarity` configured. Nothing is added to the committed
`.nevo/config.yaml`.

1. `pnpm docs:semantic index`.
2. For seeds 7001, 7002 and 7003, run on the tuning set (`questions.yaml`):
   `pnpm docs:eval --json --random 150 --random-seed <seed> --min-similarity none,<grid>`.
   The grid spans the previous 0.36 and its neighbourhood. Choose the value on the tuning set
   only.
3. Check the chosen value on the extended held-out set with the same seeds.
4. Add the table entry: model, exact instruction, value, and the report path.
5. Re-run both sets with `--min-similarity default` to confirm the resolution. The `before`
   variant is the baseline.
6. Write the report under `tools/docs/eval/reports/` (for example
   `2026-11-qwen3-0.6b-default-floor.md`). It contains:
   - the setup and the held-out commit;
   - `prefixMaxExpansions`;
   - the grid;
   - the chosen value and why it was chosen;
   - every Acceptance 2 to 4 figure per seed and set;
   - the partial words that start no corpus word, listed apart (`autoryz`, `odzysk`, …);
   - the top-10 before/after for the fixed query set;
   - random strings with any result;
   - the `lexical` timing with and without `--no-prefix`;
   - the note that a nonsense example quoted under `docs/` becomes a corpus word;
   - the commands to reproduce it.
7. Manual end-to-end check:
   - `nevo-specflow docs search zzzqqq` answers `mode: hybrid` and `(no documents match "zzzqqq")`;
   - the Runtime HTTP search answers `mode: hybrid` and `results: []`;
   - the reader against the running Runtime shows "No matching documents", with no count and no
     checkbox (Acceptance 8);
   - `nevo-specflow docs semantic status` shows the built-in default line.

**Stop rule (open question 2):** if no value meets Acceptance 2 (at most about 15% generated
strings with a vector-only result per seed and set) and Acceptance 3 (at most 2 answerable
questions lost per set) together, do not stretch the value. Write the report with the measured
trade-off, do not add the table entry, and hand the choice to the owner.

## Done when

- The table entry exists. The table check test passes with it, and the `default` re-run matches
  the chosen value.
- The committed report states everything in step 6, and its commands reproduce it.
- Acceptance 1 to 5 hold, as stated in the report. Acceptance 8 was checked by hand, and the
  result is noted in the Task result.
- `pnpm` lint, typecheck and test pass for `@nevo/specflow-docs`.
