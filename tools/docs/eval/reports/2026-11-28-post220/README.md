# Post-#220 prefix calibration (#221)

Measured on 2026-11-28. This checks the merge target requested in review: the #220
corpus plus the #221 ranking amendments, with dependency update #217 included.
It supersedes the earlier 280-document calibration for the integration decision;
[the earlier report](../2026-11-23-prefix/README.md) remains historical evidence.

## Controlled setup

- 290 documents, including proposals; 2,770 active chunks. Excluded/inactive chunks
  do not participate in the search. An obsolete stored vector is not an active chunk.
- Candidate integration checkpoint: `ad3f0d6e69e4b6edc0b5e27144e4006b8ad0e87f`
  (tree `99f7631b81de0fb7f44a89720b989f1177f61460`). This combines #220, #221,
  the two new repository-corpus regression cases and the current dependency baseline.
- Control implementation: the pre-prefix production sources at
  `59ab79ab5b966fc0dc7bea354b489d4f293823c7`, with the **same candidate documents**.
  The control checkout overlays the candidate ADR, CLI reference and Ideas search-quality
  document on #220. Baseline and candidate thus do not differ in searchable prose.
- Corpus digest: SHA-256 over sorted document paths followed by NUL and their complete
  UTF-8/LF contents: `f5600511a0f76a792e9c95b2f4023d994860b1ee847d543b359f002f94026375`.
- Active chunk identity digest: SHA-256 of JSON-encoded sorted `[id, contentHash]` pairs:
  `6c605ce363a15ea02843c56c93f3e3944ad04dfa4abd97daaf0f65939b365797`.
  Both implementations produce exactly the same 2,770 pairs.
- Manual measurements: Windows, Node 24.20.0, local Ollama
  `qwen3-embedding:0.6b`, `http://127.0.0.1:11434/v1`.
- Query instruction: `Instruct: Given a web search query, retrieve relevant passages that answer the query`
  followed by literal LF and `Query: ` (including trailing space).
- Tuning: the unchanged `questions.yaml`, 60 answerable, 10 negative, 18 handwritten
  random plus 150 generated strings (seed 15601). Holdout: unchanged
  `questions-holdout.yaml`, 20 answerable, 5 negative and 80 generated strings (seed 15602).
- Floors, prefix policy and expected owners were frozen before this rerun. Holdout
  remains verification, not another tuning set. No query was copied into `docs/`.
- All 686 question/implementation runs report hybrid mode; no endpoint failure was
  silently counted as a lexical answer.

The `.generated.json` files retain every field of the CLI outputs, with only whitespace
normalized to one array entry per line. Numeric values, result IDs, similarities,
proposal counts, summaries and per-question metrics are retained.

## Results on the same post-#220 corpus

Recall@10 is the mean fraction of expected documents retrieved per question, not
answer quality. FP counts queries with at least one **vector-only** hit, not all hits.

| Set     | Variant      | Control Recall@10 | Prefix Recall@10 | Random vector-only FP (both) | Negative vector-only FP (both) |
| ------- | ------------ | ----------------: | ---------------: | ---------------------------: | -----------------------------: |
| Tuning  | lexical      |            49.17% |           55.83% |                        0/168 |                           0/10 |
| Tuning  | hybrid, none |            92.78% |           92.78% |                      167/168 |                           2/10 |
| Tuning  | hybrid, 0.32 |            92.78% |           92.78% |                       38/168 |                           2/10 |
| Tuning  | hybrid, 0.36 |            86.94% |           87.78% |                       15/168 |                           0/10 |
| Tuning  | hybrid, 0.40 |            80.28% |           81.94% |                        3/168 |                           0/10 |
| Tuning  | hybrid, 0.42 |            78.61% |           80.28% |                        0/168 |                           0/10 |
| Holdout | lexical      |            37.50% |           52.50% |                         0/80 |                            0/5 |
| Holdout | hybrid, none |            80.00% |           80.00% |                        79/80 |                            1/5 |
| Holdout | hybrid, 0.36 |            75.00% |           80.00% |                         8/80 |                            1/5 |
| Holdout | hybrid, 0.42 |            55.00% |           65.00% |                         0/80 |                            0/5 |

At every measured floor and in lexical mode, **no individual answerable question
loses Recall@10 against the control on this same corpus**. This is checked per question,
not inferred from an aggregate. The previously reported 80% held-out recall at 0.36
is reproduced for the combined target. No threshold/default change follows from it.

## Corpus drift and limits

The tuning no-floor result is 92.78%, versus 93.61% in the earlier prefix run on the
280-document corpus. The difference is the broad Polish term `zadania`: the new
`product.specflow.ui.specification-tasks` and current workbench map displace
`architecture.runtime.task-read-composition` from TOP 10; `reference.api.task-reads`
remains. The same displacement occurs with **both** algorithms on the new corpus.
The fixture's expected owners are retained, so this difference is visible rather
than hidden by relabeling the result. The five-question contract benchmark of #220
is a separate measurement and still records its bounded 25/25 checks.

The prefix dependency is suitable for integration: it preserves per-question recall
at equal floors, improves lexical and 0.36 holdout recall, and does not increase the
measured vector-only FP counts. It does not solve #156: 0.36 still returns vector-only
hits for 8/80 held-out random strings and 1/5 negative questions. Raising the floor
to 0.42 still loses expected documents. Lexical hits can also return results for
unanswerable queries. #156 and the unfinished documentation review in #206 remain open.

## Regression tests and reproduction

`tools/docs/test/prefix-retrieval.contract.test.ts` reads the actual repository corpus
through the product's public search API, with semantic search off and no workstation
configuration or writes. It asserts TOP-10 current lexical owners and their matching
headings for Session administrative recovery and content/feedback recipes split in
#220. Both cases fail with the old algorithm and pass with the prefix algorithm.
The existing controlled-embedding tests cover preservation across a vector floor.

For each implementation, build the docs launcher, fully index the identical corpus,
and run sequentially against the same local endpoint:

```bash
node tools/docs/dist/bin.js eval --json --min-similarity none,0.32,0.36,0.40,0.42 \
  --random 150 --random-seed 15601 > tuning.json
node tools/docs/dist/bin.js eval --json --questions tools/docs/eval/questions-holdout.yaml \
  --min-similarity none,0.36,0.42 --random 80 --random-seed 15602 > holdout.json
```

To reproduce the control on the candidate corpus, restore only the three production
ranking files from `59ab79ab5` before rebuilding: `ranking/bm25.ts` and
`search/search.ts` in `packages/ai-semantic-search/src/`, and `search/search.ts` in
`packages/specflow-docs/src/`. Use separate disposable worktrees for the two variants.
Do not restore the old documentation or tune against the held-out output.
