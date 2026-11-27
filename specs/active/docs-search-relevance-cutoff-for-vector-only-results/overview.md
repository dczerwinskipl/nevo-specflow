---
id: spec.docs-search-relevance-cutoff-for-vector-only-results
type: change
title: "Docs search relevance cutoff for vector-only results"
status: draft
change: docs-search-relevance-cutoff-for-vector-only-results
---

# Docs search relevance cutoff for vector-only results

## Context

GitHub issue #156: hybrid documentation search has no relevance cutoff by default, so the vector
side always fills the top 10 and a nonsense query such as `zzzqqq` returns 10 unrelated documents.

The first stage of #156 is already on `main` (#162, #163):

- `ai.embeddings.minSimilarity` is an optional floor on the raw cosine similarity of vector
  matches. It applies before reciprocal rank fusion, never to word matches (BM25 or frontmatter
  ranking). `proposalsLeftOut` is counted with it (`packages/ai-semantic-search/src/search/search.ts`,
  `packages/specflow-docs/src/search/search.ts`).
- It has **no default**: an installation that does not set it still gets documents found by
  meaning only for a query nothing answers.
- The #155 reader empty states ("No matching documents", "Only proposals match") exist, but they
  are reachable in hybrid mode only with a configured floor.
- Calibration for `qwen3-embedding:0.6b` with the Qwen3 query instruction on this repository
  (`tools/docs/eval/reports/2026-11-qwen3-0.6b-min-similarity.md`): 0.36 removes about 88% of
  generated nonsense. It loses 2 partial-word questions per set (`commi`, `autoryz`, `tailw`,
  `odzysk`), and about 12% of random strings still get vector-only results. Relative cutoffs
  do not separate the cases. Partial words and typos are the answerable queries with the lowest
  similarity, so they are what any floor costs.

This Specification is the second stage: a calibrated built-in floor for known models, and
prefix matching for a cut-short last word, so that the floor costs fewer real results.

## Goal

With the measured local setup (`qwen3-embedding:0.6b` plus the Qwen3 query instruction, no
`minSimilarity` configured), hybrid search returns no results for nonsense queries such as
`zzzqqq`. Real queries keep their useful results, including cut-short last words. Result counts and
`proposalsLeftOut` follow the effective floor, and the #155 empty states become reachable without
any configuration beyond the endpoint, model and instruction.

1. **Built-in per-model floor.** When `ai.embeddings.minSimilarity` is absent, the product
   applies a calibrated floor for a known **model + exact query instruction** pair. The first
   entry is `qwen3-embedding:0.6b` with the Qwen3 instruction
   (`Instruct: Given a web search query, retrieve relevant passages that answer the query\nQuery: `),
   at a value recalibrated in this change.
   - Any other model, or the same model with another or no instruction, gets no floor (behaviour
     as today).
   - An explicit `minSimilarity`, including `0`, always wins over the default.
   - The known-model table belongs to the documentation consumer (`@nevo/specflow-docs`). The
     engine `@nevo/ai-semantic-search` stays product-neutral and has no default (ADR 0021).
2. **Prefix matching for a cut-short last word.** Only the query's **last word** can match as a
   prefix of corpus words. It must have at least **four letters** after the tokenizer's
   normalization, and it must **not be a word of that ranking's corpus**. A complete word
   (`task`, `spec`) ranks exactly as today; a cut-short one (`commi`, `tailw`) also matches the
   words it starts. The number of words one prefix expands to is bounded.
   - A prefix match is a word match: it counts for `wordMatch`, is marked in `snippetMatches`, and
     is never dropped by the floor.
   - It applies to the BM25 section ranking and to search's frontmatter ranking, in both hybrid
     and lexical mode.
   - It cannot help a partial word in another language than the corpus. On `docs/` (English) no
     word starts with `autoryz` or `odzysk`, so those questions stay a cost of the floor.
3. **Recalibration on a larger fixed query set.** The floor and prefix matching are evaluated
   together.
   - `tools/docs/eval/questions-holdout.yaml` is extended with new held-out questions (more
     partial words, typos and near-domain questions without an answer), written **before** the
     value is chosen.
   - A committed eval report compares the top 10 before and after the change on the fixed query
     set.
4. **The effective floor is visible.** `nevo-specflow docs semantic status` (text and `--json`)
   reports the floor a search uses and where it comes from: configured, the built-in default for
   the model, or none.

## Non-goals

- **No single floor for all models:** a model or instruction outside the table keeps no floor.
- **No default query instruction:** a known model does not bring its instruction. The
  instruction stays a separate opt-in key, so existing qwen3 users without one see no ranking
  change from the instruction.
- **No answerability signal:** no reranker or lexical/vector agreement signal. The floor stays
  a relevance filter for vector-only candidates, not a confidence that the documentation answers
  the question.
- **Prefix matching only for the last word:** no prefix matching for other query words, no
  completion of a last word that is already a corpus word, and no stemming or fuzzy/typo
  matching.
- **The floor is shown only in `semantic status`:** `docs search` output, its `--json` contract
  and the HTTP search API do not show it.
- **`find` is unchanged:** it keeps its exact-word and plural-folding matching.
- **No committed setting:** nothing is added to this repository's committed `.nevo/config.yaml`.
  The repository relies on the built-in default.
- **No eval in CI:** no CI job runs the model eval. It stays a manual `pnpm docs:eval`.
- **No UI redesign:** the #155 empty states and quiet lines keep their design. Only wording that
  states "hybrid search always returns its best candidates" changes.

## Constraints

- **Scale per model and instruction:** a default applies only to the exact pair it was measured
  for.
- **Not part of the index identity:** the floor, default or explicit, never triggers a rebuild,
  as today.
- **Runtime reads it at start:** the Runtime resolves the effective floor (explicit or default)
  from the configuration it was started with. The CLI resolves it on every command.
- **Same floor everywhere:** the CLI search, the Runtime HTTP search and `proposalsLeftOut` use
  the same effective floor.
- **Bounded prefix matching:** prefix expansion has a fixed bound. It does not let a short or
  common prefix match most of the corpus, and it does not make a search measurably slower on this
  repository.
- **Complete words are untouched:** a query whose last word is a word of a ranking's corpus is
  ranked by that ranking exactly as before this change.
- **One term's weight per prefix:** a prefix that expands to several words weighs no more than one
  query word, so a short prefix does not outrank documents that match several query words.
- **Calibration discipline:** the value is chosen on the tuning set and checked on the extended
  held-out set, with generated nonsense (`--random 150`, seeds 7001, 7002 and 7003), top 10.
- **Tests stay offline:** they use small fixtures with fake embeddings and no model.

## Affected Areas

- **`packages/ai-semantic-search`:** BM25 tokenization or query expansion for a last-word prefix
  (`src/ranking/`), and the search request option enabling it.
- **`packages/specflow-docs`:**
  - embeddings settings and the known-model default table (`src/embeddings/`);
  - effective-floor resolution for CLI and Runtime (`src/search/`, `src/semantic-index/refresh-policy.ts`);
  - frontmatter-ranking prefix matching;
  - snippet marks;
  - `semantic status` (`src/semantic-index/status.ts`).
- **`@nevo/specflow-contracts`:** `DocsStatus` (`src/docs/semantic-status.ts`) gains the effective
  floor. The search contracts (`DocsSearchResult`, `WorkspaceDocsSearch`) keep their shape; only
  their descriptions change.
- **Runtime workspace docs search:** effective floor at start, `proposalsLeftOut` and counts.
- **`tools/docs`:**
  - `pnpm docs:eval` measures the built-in default and prefix matching, and compares the top 10
    before and after;
  - `tools/docs/eval/questions-holdout.yaml` is extended, with `zzzqqq` among its random strings;
  - a new report goes under `tools/docs/eval/reports/`.
- **Docs:**
  - `docs/reference/configuration/documentation-and-embeddings.md` (default table, "no default"
    text);
  - `docs/reference/cli/nevo-specflow-docs.md` (relevance cutoff, word match, ranking words);
  - `docs/reference/api/workspace-docs.md`;
  - ADR 0021 amendment;
  - `docs/product/specflow/ui/documentation-reader-search.md` (semantic-only matches wording,
    without the literal `zzzqqq`, which is a corpus word while a page under `docs/` quotes it;
    see `decisions.md`, D9);
  - `docs/engineering/repository/local-setup.md` (the manual `minSimilarity` line is no longer
    needed for qwen3);
  - `docs/ideas/semantic-docs/search-quality.md`.

## Acceptance Criteria & Verification

Setup for the calibration criteria: this repository's `docs/` with a full index, the local
`qwen3-embedding:0.6b` endpoint, the Qwen3 instruction, and **no `minSimilarity` configured**.
The comparison baseline is the same setup with no floor and no prefix matching.

1. **Nonsense returns nothing found by meaning.** `zzzqqq` returns no results in hybrid mode
   (`mode: hybrid`, empty `results`), in the CLI and in the Runtime HTTP search. No hand-written
   random string in the eval sets gets a vector-only result (`wordMatch: false`). Some of those
   strings contain real corpus words (`a`, `7`); their word matches stay, as for any query.
2. **Bounded generated nonsense.** For each seed (7001, 7002, 7003) and each set (tuning,
   extended held-out), at most about **15%** of the generated random strings get any vector-only
   result (`wordMatch: false`) in the top 10.
3. **Real queries keep their results.** Per set, at most **2** answerable questions lose every
   expected document from the top 10 compared with the baseline. The report states Recall@5,
   Recall@10 and MRR overall and per class (correct, partial, typo), and the no-answer false
   positives.
4. **Partial words gain.** Every cut-short last word of the eval sets that starts a corpus word
   (`commi`, `tailw` and the new held-out ones) finds its expected document by word match, with
   any floor. The report lists the partial words that start no corpus word (`autoryz`, `odzysk`)
   apart, with their result.
5. **Top 10 before/after.** A committed report under `tools/docs/eval/reports/` lists, for the fixed
   query set, the top 10 before and after, the chosen default value and why it was chosen. The
   eval command can reproduce it.
6. **Default resolution.**
   - The known pair without `minSimilarity` uses the default.
   - Another model, another instruction or no instruction uses no floor.
   - An explicit value, including `0`, wins.
   - The resolution is covered by unit tests.
7. **Counts follow the floor.** With the effective floor, `proposalsLeftOut`, the result count and
   the "Include proposals (N)" number count only what passes the floor. A query whose only
   passing results are proposals reaches "Only proposals match". Covered by tests with fake
   embeddings.
8. **#155 empty states reachable.** In the reader with the default setup, `zzzqqq` shows "No
   matching documents" (no count, checkbox hidden when no proposals). This is verified in the
   reader against the running Runtime, and in UI tests from a hybrid answer with empty results.
9. **Prefix matching bounds.** Tests with fixtures cover these cases:
   - Only the last word of four or more letters expands; a last word of three letters does not.
   - A last word that is a corpus word does not expand, and its ranking is unchanged.
   - The expansion bound holds.
   - A prefix weighs no more than one query word.
   - A prefix match sets `wordMatch`, marks `snippetMatches`, and is not dropped by the floor.
   - The frontmatter ranking uses the same rule.
10. **Status shows the floor.** `semantic status` shows the effective floor and its source in text
    and `--json`: configured, built-in default and none. Covered by tests.
11. **Docs and checks pass.** The affected documentation states the default and prefix matching,
    and no longer says hybrid search always fills the limit for known models. `pnpm` lint,
    typecheck and tests and `nevo-specflow docs check` pass.
