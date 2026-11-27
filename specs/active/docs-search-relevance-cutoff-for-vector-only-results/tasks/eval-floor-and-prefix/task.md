# Eval: default floor, prefix switch and before/after comparison

## Goal

`pnpm docs:eval` can measure the built-in default floor and prefix matching. Every run compares
its top 10 with the behaviour before this change, so the calibration Task can produce the
committed report (`overview.md`, Acceptance 2 to 5).

Design: `decisions.md` D8 (owner). Contract: `backend.md`, `tools/docs` (`pnpm docs:eval`).

## Scope

In `tools/docs` (`src/app/run-eval.ts`, the CLI options, the report writers):

- `--min-similarity <floors>` accepts `default` next to `none` and numbers, and the default list is
  `default`. `default` is `effectiveRelevanceFloor` for the run's configuration and instruction
  (`--query-instruction`, `--no-query-instruction`). The variant is named `hybrid@default`, and
  its summary carries the resolved `minSimilarity` and `source`.
- `--no-prefix` runs the `lexical` and hybrid variants without prefix matching. `context` is
  unaffected.
- A `before` variant always runs: hybrid, no floor, no prefix. The query is embedded once, so this
  is one extra ranking and no extra embedding.
  - The JSON holds each question's top-10 ids for `before` next to the other variants.
  - The text report lists the questions whose top 10 differs between `before` and the first hybrid
    variant.
- The report also states:
  - `prefixMaxExpansions`;
  - the resolved floor and its source;
  - per set, the share of generated random strings with any vector-only result in the top 10;
  - answerable questions that lose every expected document compared with `before`;
  - Recall@5, Recall@10 and MRR overall and per class (correct, partial, typo);
  - no-answer false positives;
  - `falsePositives.random.withAny`, printed for `random` (reported, not a bar);
  - the `partial` questions with empty `SearchEngine.lastWordCompletions`, listed apart with their
    result;
  - the elapsed ranking time of the `lexical` variant.

Out of scope: choosing a value, the question sets, documentation.

## Done when

- `tools/docs/test` covers:
  - parsing `default`, `none`, numbers and invalid entries of `--min-similarity`;
  - `--no-prefix`;
  - `default` resolved from the run's instruction (configured, built-in from an injected table,
    and none);
  - the `before` variant in JSON and the text diff list;
  - the new report fields, including the partial words without completions.
- Tests stay offline (fake embeddings, small fixtures).
- `tools/docs/README.md` (or the eval's usage text) describes the new options.
- `pnpm` lint, typecheck and test pass for `tools/docs`.
