# Vector-only relevance verification (#156)

The candidate adds optional verification of vector-only documentation hits. This report compares
the existing hybrid ranking with the same ranking followed by the configured verifier, on the
same candidate corpus. Both use the existing embedding cosine floor 0.36. The control disables
only `ai.reranking`; it retains the bounded lexical prefixes introduced in #221.

The evaluated profile uses `Qwen3-Reranker-8B`, revision
`77d193c791ed757ca307ee72715aa132723da912`, NF4 double quantization with FP16 compute, the
official web-search instruction and input template, 8192 input tokens and model batches of 16.
Its normalized score threshold is **0.01**, with **four Unicode letters/digits** required for
vector-only hits. Short literal labels such as UI and Git remain searchable through words.

The verifier receives the original query and the best matched chunk's embedding text, including
its contextual metadata. Word matches, including bounded lexical prefixes, are preserved.
Verification removes candidates without reordering or backfilling. Both proposal visibility
rankings use the same policy and share verification over their distinct candidate texts. An
unavailable verifier produces a stated lexical fallback rather than unverified vector results.

## Results

| Set                       | Answerable | Recall@10 before → verified | Random vector-only FP before → verified | Negative vector-only FP before → verified |
| ------------------------- | ---------: | --------------------------: | --------------------------------------: | ----------------------------------------: |
| Tuning                    |         60 |             87.78% → 87.78% |                          15/168 → 0/168 |                               0/10 → 0/10 |
| Prefix regression         |         20 |                   80% → 80% |                             8/80 → 0/80 |                                 1/5 → 0/5 |
| 0.6B rejection regression |         20 |                   95% → 95% |                          20/200 → 0/200 |                                 0/6 → 0/6 |
| 4B rejection regression   |         20 |                   75% → 75% |                          14/200 → 0/200 |                                 0/6 → 0/6 |
| Independent 8B acceptance |         20 |                   70% → 70% |                          21/200 → 0/200 |                                 1/6 → 0/6 |

Across **140 answerable questions, 848 random samples and 33 negative questions**, no previously
retrieved expected authoritative owner is lost. Verified result IDs are ordered subsets of the
control IDs, without backfill. All **2042 primary responses** across both variants remain hybrid;
the zero vector-only counts are not hidden lexical fallbacks. Exact checks and aggregate counts
are recorded in [`summary.generated.json`](summary.generated.json).

The independent set's six expected owners missing before verification are still missing. Its
unanswerable queries retain word matches for 22/200 random and 4/6 negative questions. This
profile therefore preserves measured useful retrieval and rejects the measured vector-only
noise; it does not solve all retrieval misses or classify every unanswerable query as empty.

Recall@10 is the mean fraction of expected authoritative document IDs retrieved per answerable
question. It measures retrieval, not generated-answer accuracy or completeness of every contract.
The owner-preservation comparison additionally checks the exact expected IDs previously present,
so an exchange of one expected owner for another cannot hide a regression.

False positives here mean queries labeled unanswerable that receive at least one **vector-only**
hit. Word matches are intentionally retained; the recorded `withAny` counts show the remaining
results for unanswerable queries. A zero vector-only count does not mean every such query is empty.

## Calibration and independence

The initial raw-similarity experiments could not separate all useful Polish queries from noise.
Raising the embedding floor alone lost useful results. Centering, noise-reference comparisons
and alternative embedding instructions also had overlapping useful/noise scores.

BGE's multilingual reranker lost too many Polish owners in exploratory measurements. Qwen3
0.6B passed the training queries with one profile, but lost `jak napisac storie` in the earlier
holdout. A later joint profile passed that holdout, then lost two expected owners and retained
3/200 random vector hits in a new set. These results are retained in `rejected-qwen06/`.

Qwen3 4B with floor 0.36, score 0.016 and query length four preserved the first 100 questions,
then lost the owner for `kontynuac` and retained `語本字국` on the next independent set. Their
scores were approximately 0.0131 and 0.0196 respectively, so a scalar threshold could not retain
the former while removing the latter. The actual CLI comparisons are in `rejected-qwen4/`.

Those exposed sets became development/regression data. The 8B NF4 profile was selected against
all 120 exposed answerable questions and their existing negative/random samples. At score 0.01
and query length four it retained all previously retrieved expected owners and removed all
vector-only false positives in those exploratory comparisons. A lower score of 0.005 still
admitted a generated string in the earlier holdout; 0.02 lost a useful Polish question.

`questions-reranker-acceptance-v2.yaml` is the new independent check. Its queries and expected
owners were fixed before the first prediction on that set; one concurrency question was audited
against its owning contract before evaluation. The profile was not tuned against its results.
The random sets use separate seeds; independently generated samples can repeat short strings.

The original independent comparison is retained as `acceptance-first-pass-*.generated.json`
(Transformers 4.57.6). Dependency review subsequently rejected that library version; the shipped
helper pins Transformers 5.24.1 and Accelerate 1.16.0, also replacing rejected Accelerate 1.13.0.
All five verified sets were replayed on these versions with the
same model, quantization and thresholds, without retuning.
After that first pass, the discovery ADRs and UI presentation contract were aligned with the
implemented optional policy. The final tables replay all frozen fixtures on that final corpus,
without changing the profile or expected owners. No fixture questions were added to documentation.
The measured source and final snapshot are in [`corpus.generated.json`](corpus.generated.json):
285 searchable documents, including 192 non-proposal documents, and 2774 indexed chunks.

[`left-out-smoke.generated.json`](left-out-smoke.generated.json) also exercises the public
`searchDocumentationWithLeftOut` API with the Runtime's 7000 ms answer budget. The original
nonsense example returns no results and no omitted proposals in hybrid mode. `lokali` retains
the localization owner; `kontynuac` retains the continuation owner and reports exactly one
omitted proposal, matching a separate include-proposals search. Each recorded duration covers
both calls; it is a smoke measurement, not a latency benchmark. This checks product behavior
in addition to the evaluation command's separate proposal diagnostic.

The final measurements call the actual product search API and actual model endpoints through
the repository CLI. Every primary result's mode is recorded. Lexical fallbacks must not be
interpreted as successful rejection by the model. The runs use a loaded, warmed service; service
startup and heavy resource contention can still trigger the bounded lexical fallback.

`contention-tuning.generated.json` retains an additional post-upgrade run during which the serial
service also handled the API smoke. Two queries returned `lexical (endpoint-unreachable)`, and
Recall@10 fell to 84%. This is not counted as successful rejection. The tuning comparison in the
table was repeated on the warmed service in isolation with identical settings. The helper is not
a concurrent production serving solution; the bounded fallback remains observable and necessary.
`timeout-regression-4b.generated.json` retains another post-upgrade pass with one lexical fallback
and Recall@10 of 70% instead of 75%, even without the overlapping smoke. Across the first five-set
post-upgrade pass, 3/1021 primary responses fell back to words. The table describes the subsequent
warmed comparison, including repeated tuning and 4B-regression sets, not a guarantee of endpoint
availability. Deadline failures can lose useful vector-only owners, which is why the fallback mode
is explicit; callers must not treat a lexical response as evidence of verified semantic rejection.

## Reproduction

Build the docs launcher, configure the profile in
[`tools/docs-reranker/README.md`](../../../../docs-reranker/README.md), start that service and wait
for `/health`, then refresh the embedding index:

```bash
pnpm turbo run build --filter=nevo-repo-docs
node tools/docs/dist/bin.js semantic index
```

Run each control with `--no-reranking`, then repeat without that flag:

```bash
node tools/docs/dist/bin.js eval --json --search-only --min-similarity 0.36 \
  --no-reranking --random 150 --random-seed 15601
node tools/docs/dist/bin.js eval --json --search-only --min-similarity 0.36 \
  --no-reranking --questions tools/docs/eval/questions-holdout.yaml --random 80 --random-seed 15602
node tools/docs/dist/bin.js eval --json --search-only --min-similarity 0.36 \
  --no-reranking --questions tools/docs/eval/questions-reranker-validation.yaml --random 200 --random-seed 15603
node tools/docs/dist/bin.js eval --json --search-only --min-similarity 0.36 \
  --no-reranking --questions tools/docs/eval/questions-reranker-final.yaml --random 200 --random-seed 15604
node tools/docs/dist/bin.js eval --json --search-only --min-similarity 0.36 \
  --no-reranking --questions tools/docs/eval/questions-reranker-acceptance-v2.yaml --random 200 --random-seed 15605
```

`--search-only` omits the separate context/lexical discovery variants while preserving the hybrid
search, proposal diagnostics and similarity diagnostic. Each run freezes one corpus snapshot.
The control and verified files record every query and retained ID; `corpus.generated.json`
identifies the measured source, content-hash snapshot, embedding weights and model profile.

The final measured environment used PyTorch 2.11.0+cu128, Transformers 5.24.1, Accelerate 1.16.0,
bitsandbytes 0.49.2 and an RTX 4070 Ti SUPER with 16 GB VRAM, alongside the existing embedding
model. The 8B weights download is about 16 GB. Native model libraries are confined to the
optional development service; they are not dependencies of the TypeScript product or CI.

## Limits

The thresholds belong to this model revision, quantization, instruction, candidate text format
and corpus. They are not probabilities of answer correctness or universal defaults. There is
no added default endpoint or automatically installed second model. Other corpora, languages,
models, precisions or instructions need their own calibration. The query-length bound is a
separate configurable choice; its default is zero, while this English/Polish profile uses four.

Automated tests use controlled embeddings and fake verification, covering empty hybrid results,
proposal-only matches, owner preservation, counters, response validation, failure fallback,
deadlines and trusted Runtime configuration. Real-model calibration remains a manual experiment.
