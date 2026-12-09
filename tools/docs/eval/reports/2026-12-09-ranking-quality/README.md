# Docs search ranking quality — query framing, BM25F and single-stage RRF

Evaluates three universal, corpus-independent ranking improvements over `origin/main` (`381cdf9b0`):

- **A1:** Opt-in lexical query-frame and conservative function-word filtering (`filterLexicalQueryTerms`, EN + PL). Strips leading conversational frames (`how do i`, `can i`, `jak mogę`) and possessive emphasis bigrams (`my own`, `your own`) while preserving standalone domain/config terms (`own vs any session policy`, `can execute task`), negations (`not`, `no`, `without`), single-word queries (preserving `#221` prefix matching), embeddings/reranker input, `docs:find` and `docs:context`.
- **A2:** Field-weighted BM25F (`leafHeading = 2.0`, `ancestorHeadings = 1.0`, `body = 1.0`) with the leading ATX heading line stripped from `body` to eliminate heading double-counting.
- **A3:** Single-stage unit-level weighted RRF (`vectors = 2.0`, `bm25 = 1.0`, `frontmatter = 0.75`), replacing the prior double RRF (`RRF(RRF(bm25, vectors), frontmatter)`), while preserving `wordMatch`, `minSimilarity`, `#229` vector-only reranker verification and `proposalsLeftOut`.

## Setup and latency scope

- **Embedding model:** `qwen3-embedding:0.6b` on GPU (`127.0.0.1:11434/v1`, `OLLAMA_KEEP_ALIVE=-1`)
- **Query instruction:** `"Instruct: Given a web search query, retrieve relevant passages that answer the query\nQuery: "`
- **Vector floor:** `minSimilarity: 0.36` (no `ai.reranking` server running during this run)
- **Latency (`AvgMs`):** in-memory lexical + RRF ranking time per query with precomputed query vectors (excludes HTTP query-embedding round-trip).

## Hybrid ablation — Nevo SpecFlow (`questions.yaml`, 60 answerable, 28 negative)

| Variant                                  |       R@1 |       R@5 |      R@10 |       MRR |    NegAny |    AvgMs |
| ---------------------------------------- | --------: | --------: | --------: | --------: | --------: | -------: |
| Baseline (double RRF)                    |     0.433 |     0.772 |     0.853 |     0.633 |     15/28 |     3.49 |
| Baseline + A1                            |     0.508 |     0.781 |     0.853 |     0.698 |     15/28 |     2.29 |
| Baseline + A2 (BM25F 2.0)                |     0.417 |     0.772 |     0.853 |     0.620 |     15/28 |     3.28 |
| Baseline + A3 (1.0 / 1.0 / 0.75)         |     0.475 |     0.789 |     0.853 |     0.667 |     15/28 |     2.47 |
| A1 + A3 (no A2, 2.0 / 1.0 / 0.75)        |     0.533 |     0.806 |     0.861 |     0.707 |     15/28 |     2.14 |
| A1 + A2(2.0) + A3 (1.0 / 1.0 / 0.75)     |     0.508 |     0.781 |     0.844 |     0.697 |     15/28 |     2.59 |
| A1 + A2(2.0) + A3 (1.5 / 1.0 / 0.75)     |     0.517 |     0.781 |     0.844 |     0.698 |     15/28 |     2.31 |
| **A1 + A2(2.0) + A3 (2.0 / 1.0 / 0.75)** | **0.533** | **0.806** | **0.861** | **0.708** | **15/28** | **2.34** |

## Hybrid ablation — Nevo SpecFlow (`questions-holdout.yaml`, 20 answerable, 5 negative)

| Variant                                  |       R@1 |       R@5 |      R@10 |       MRR |  NegAny |    AvgMs |
| ---------------------------------------- | --------: | --------: | --------: | --------: | ------: | -------: |
| Baseline (double RRF)                    |     0.475 |     0.700 |     0.750 |     0.600 |     5/5 |     2.94 |
| Baseline + A1                            |     0.475 |     0.700 |     0.750 |     0.600 |     4/5 |     2.57 |
| Baseline + A2 (BM25F 2.0)                |     0.475 |     0.700 |     0.750 |     0.589 |     5/5 |     3.34 |
| Baseline + A3 (1.0 / 1.0 / 0.75)         |     0.575 |     0.700 |     0.775 |     0.650 |     5/5 |     2.63 |
| A1 + A3 (no A2, 2.0 / 1.0 / 0.75)        |     0.575 |     0.700 |     0.725 |     0.648 |     4/5 |     2.57 |
| **A1 + A2(2.0) + A3 (2.0 / 1.0 / 0.75)** | **0.575** | **0.700** | **0.725** | **0.641** | **4/5** | **2.76** |

## Production `pnpm docs:eval` verification (final weights)

Run directly through the production `searchDocumentation` pipeline (`pnpm docs:eval`, **without an active `ai.reranking` server**; reranker integration remains covered by the automated unit test suite):

- **`questions.yaml` (`hybrid@0.36`):** Recall@5 = **0.806**, Recall@10 = **0.861**, MRR = **0.710**, vector-only false positives (`VecFP`) = **5/28** (negative 4/10, random 1/18 — unchanged vs baseline 5/28), negative/random with any document (`NegAny`) = **15/28** (negative 9/10, random 6/18 — unchanged vs baseline 15/28).
- **`questions-holdout.yaml` (`hybrid@0.36`):** Recall@5 = **0.700**, Recall@10 = **0.725**, MRR = **0.644**, vector-only false positives (`VecFP`) = **1/5** (unchanged vs baseline 1/5), negative with any document (`NegAny`) = **4/5** (down from baseline 5/5).

## Real CLI verification on Nevo .NET (`51` docs, `436` chunks)

- `"how do I write my own handler"` (hybrid `2.0/1.0/0.75`): `guides.commands`, `guides.events`, `development.extension-points`, `guides.queries` (`guides.inbox-outbox` removed from top 4).
- `"own vs any session policy"`: `packages.nevo-web-authorization` (#1, `own` preserved).
- `"handler without transaction"`: `development.transaction-model` (#1, `without` preserved).
- `"IMessageHandler"`: `development.extension-points`, `development.messaging-pipeline`, `development.processing-model`, `packages.nevo-messaging` (#1–#4).
