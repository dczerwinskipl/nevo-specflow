# Decisions

The design of the built-in relevance floor and last-word prefix matching. It reconciles
`overview.md`, `behaviour.md`, `ux.md` and `backend.md` with ADR 0020, ADR 0021 and the code on
`main`. Each decision lists the alternatives it was chosen over. Decisions marked **owner** were
taken by the product owner in the design Session on 2026-11-27. The others are design choices
within the Specification.

## Facts the design rests on

Measured on this checkout's `docs/` (288 Markdown files, 2,642 heading sections, 9,618 distinct
tokens; the tokenizer is the engine's `tokenize`):

- **`zzzqqq` is a word of `docs/`.** `docs/product/specflow/ui/documentation-reader-search.md`
  (Semantic-only matches) quotes it as the nonsense example. BM25 word-matches that section today,
  so as written, Acceptance 1 and 8 could not hold whatever the floor (D9).
- **Completions per prefix.** These are prefixes that are not words and start longer words:

  | Prefix length | Prefixes | Median | p90 | p99 | Max |
  | ------------- | -------- | ------ | --- | --- | --- |
  | 4             | 1,776    | 2      | 8   | 25  | 72  |
  | 5             | 2,416    | 1      | 5   | 16  | 38  |
  | 6             | 2,552    | 1      | 4   | 11  | 34  |

  Examples: `commi` 17 (`commit` 250 sections, `commits` 139, `committed` 134, … `commicie` 1),
  `provid` 18, `docu` 28, `conf` 39, `tailw` 1, `storyb` 1, `openap` 1, `releas` 5.
- **Eval partial words.** `autoryz`, `odzysk`, `lokaliz`, `transkrypt` and `sesje` start no word
  of `docs/`. `zadania`, `archetyp` and `claim` are words already, so they are not completed.
- **BM25 counts per chunk.** `createSearchEngine` builds one BM25 index over every chunk it is
  given (heading path plus text, proposals included). It applies the consumer filter after
  ranking. Document frequency is per chunk, so a section longer than 2,000 characters counts once
  per chunk.
- **Excerpts already match completions.** `excerpt.ts` `matches(term, word)` accepts two words
  that share `max(4, shorter - 2)` leading letters. Any token of at least four letters therefore
  matches every word it starts. The same rule also matches `command` for `commi`, and for
  `commit` today (D10).
- **The frontmatter ranking folds plurals.** `rankByContent` compares `foldEnglishPlural` forms
  (`tasks` → `task`, `releas` → `relea`). Its document frequency is counted over the documents it
  is given.

## D1. The floor table and its resolution live in `@nevo/specflow-docs`

**Decision.**

- `src/embeddings/relevance-floor.ts` holds `BUILT_IN_RELEVANCE_FLOORS` and
  `effectiveRelevanceFloor(settings, table = BUILT_IN_RELEVANCE_FLOORS): RelevanceFloor`.
- Resolution:
  1. a configured `minSimilarity` wins, including `0`;
  2. otherwise the entry whose `model` and `queryInstruction` equal the settings exactly, compared
     as strings;
  3. otherwise `none`.
- `openDocsSearch` writes the resolved value into `IndexVectors.minSimilarity`. Every search path
  reads it from there: the CLI, `searchDocumentationWithLeftOut` (and with it the Runtime) and
  the eval.
- `semanticStatus` calls the same function for `DocsStatus.relevanceFloor`.

**Alternatives.**

- *A default in the engine:* rejected. ADR 0021 keeps the engine product-neutral and without
  model names.
- *Fill `EmbeddingsSettings.minSimilarity` while parsing the configuration:* rejected. Status
  could no longer tell `configured` from `default`, and the `docs-configuration` tests would
  change meaning.
- *Normalize the instruction (trim, line endings) before comparing:* rejected. The floor was
  measured for one exact query prefix, and another one changes the similarity scale.

**Consequences.**

- The table parameter is a test seam. The resolution tests use their own table, so the code
  lands before the calibration chooses the value. The `qwen3-embedding:0.6b` entry is added with
  the calibrated value and its report (Sequencing).
- The Runtime resolves the floor once per corpus instance, through `openDocsSearch` in
  `corpus-instance.ts`. It needs no change of its own.

## D2. The engine owns the prefix rule; the consumer owns the bound

**Decision.**

- `@nevo/ai-semantic-search` gains `SearchRequest.lastWordPrefix?: { readonly maxExpansions:
  number }`. Absent, BM25 is unchanged (ADR 0021 consumers other than docs are unaffected).
- The engine exports:
  - `PREFIX_MIN_CHARS = 4`;
  - `lastWordPrefixCandidate(query): string | undefined`. It returns the last token of
    `tokenize(query)` when the token has at least `PREFIX_MIN_CHARS` code points;
  - `selectCompletions(candidate, documentFrequency, maxExpansions): string[]`. It returns the
    terms that start with the candidate and are longer than it, most frequent first, ties in
    code-unit order of the terms, at most `maxExpansions`;
  - `SearchEngine.lastWordCompletions(query, options)`. It returns the completions the BM25
    ranking uses for this query, empty when there are none. Tests and the eval (D8) use it.
- `Bm25Index` keeps a sorted term array next to its `documentFrequency` map. The prefix range is
  found by binary search, so completion costs no scan of the vocabulary.
- `@nevo/specflow-docs` defines `PREFIX_MAX_EXPANSIONS` in `src/search/search.ts`. `rank` passes
  it to the engine and to `rankByContent`.

**Alternatives.**

- *Expand in the consumer by appending completions to the query string:* rejected. Each
  completion would become its own BM25 term, which breaks "one term's weight per prefix". The
  consumer also cannot see the BM25 vocabulary.
- *Always on in the engine:* rejected. It changes BM25 for every consumer and breaks Invariant 5
  of `backend.md`.
- *The bound in the engine:* rejected. How far a prefix may spread is the consumer's ranking
  policy, like `limit`. The engine validates `maxExpansions` as a positive integer
  (`RangeError`).

## D3. BM25 scores a prefix as one merged term (owner)

**Decision.**

Let `C` be the kept completions, `N` the number of BM25 documents (chunks) and `norm(d)` the
existing length normalizer. For each chunk `d`:

- `tf_C(d) = Σ tf_c(d)` over `c ∈ C`;
- `df_C` is the number of chunks with `tf_C > 0`;
- `idf_C = log(1 + (N − df_C + 0.5) / (df_C + 0.5))`;
- the candidate contributes `idf_C · tf_C(d) · (k1 + 1) / (tf_C(d) + norm(d))`.

The candidate contributes nothing as itself, because it is not a term of the index.

Without a candidate (no last token of four code points, or the last token is an index term), the
term list and the arithmetic are exactly today's.

**Alternatives.**

- *Best completion per chunk:* the highest per-completion BM25 score, each with its own idf. This
  is what the specification first wrote. Rejected because rare completions have the highest idf:
  for `commi`, a chunk with the typo `commicie` (df 1, idf ≈ 7.5) would outrank the commit
  conventions (`commit`, df 250, idf ≈ 2.35).
- *Sum of the completions' scores:* rejected. It weighs up to `|C|` query words.

**Consequences.**

- The prefix saturates like one word: at most `idf_C · (k1 + 1)`. Because `df_C >= df_c` for each
  completion, it also weighs no more than its most specific completion would.
- `behaviour.md` Prefix matching rule 5 and `backend.md` carry this definition.
- Acceptance scenario 8 ("five completions do not outrank two query words") holds for a fixture
  where the two words' idf sum exceeds `idf_C · (k1 + 1)`. The test states that.

## D4. `PREFIX_MAX_EXPANSIONS = 16` (owner)

**Decision.** One constant, `16`, shared by both rankings.

**Alternatives.**

- *8:* it cuts about 150 of the 4-letter prefixes and keeps 8 of `commi`'s 17 completions.
- *32:* it almost never cuts, and a 4-letter prefix then mixes unrelated families (`conf`:
  `config`, `conflict`, `confirm`, …), which lowers `idf_C`.

**Reasons.**

- 16 covers the p99 of 5-letter prefixes.
- For `commi` it keeps every real form and drops only compound identifiers and typos with df 1.
- Cost per query is at most 16 extra map lookups per chunk (about 42,000 on `docs/`) and one
  binary search.

The eval report states the value (D8).

## D5. One vocabulary per ranking (confirms the Specification)

**Decision.**

- **Section ranking:** the terms of the engine's BM25 index, which covers every chunk, proposals
  included.
  - "Most sections" in `behaviour.md` rule 4 means most BM25 documents (chunks).
  - The consumer filter then removes proposal chunks, as it does for any match.
- **Frontmatter ranking:** the folded content-field terms of the documents `rankByContent` is
  given. These are the searched documents, without proposals unless they are included.

**Alternatives.**

- *A filter-aware BM25 vocabulary:* rejected. It needs a recount per request over the accepted
  chunks. A completion found only in proposals simply finds nothing current, and the floor is not
  involved.
- *One shared vocabulary for both rankings:* rejected. A word that is a heading term but in no
  frontmatter would then never complete in the frontmatter ranking. The two rankings already
  normalize differently (plural folding).

**Consequences.** In `searchDocumentationWithLeftOut` the run that includes proposals can complete
differently from the run without them. That is what including proposals would show, so
`proposalsLeftOut` stays the count of that run.

## D6. The candidate rule (confirms the Specification)

**Decision.**

- The candidate is the last token of the query after the shared tokenizer. It needs at least four
  code points (`[...token].length`), letters or digits alike, as the tokenizer counts them.
- The rule is the same for both rankings (`lastWordPrefixCandidate`). Each ranking then decides
  on its own whether the candidate is a word of its vocabulary.

**Alternatives.**

- *Letters only:* rejected. The tokenizer does not tell digits apart. A digit-run completion
  (`1234` → `12345678`) is rare and shows in the report's "random with any result" line.
- *UTF-16 length:* rejected. It would count a letter outside the Basic Multilingual Plane twice.

## D7. Prefix matching in the frontmatter ranking

**Decision.** `rankByContent(docs, query, limit, options?)` with
`options.lastWordPrefix?: { maxExpansions }`:

1. The candidate comes from `lastWordPrefixCandidate(query)` and is unfolded.
2. It is a word when `foldEnglishPlural(candidate)` is a content-field term of `docs`. Then there
   is no completion, and the ranking is today's: today a query token matches by its folded form.
3. The completions are the folded content-field terms that start with the unfolded candidate and
   differ from it. Common terms (`COMMON_TERM_DOCUMENT_FRACTION`) are dropped first, then the
   bound applies, most documents first, ties in term order.
4. The candidate's query term is satisfied in a field when the field holds any kept completion. It
   counts once in `matchedTerms` and adds the field weight once per field.

`find`, `context` (`searchDocs`, `scoreDoc`) and `rankByContent` without the option are unchanged.

**Alternatives.**

- *Prefix with the folded candidate:* rejected. Folding a cut-short word removes letters the user
  typed (`releas` → `relea` would also complete `relearn`).
- *An unfolded vocabulary:* rejected. It needs a second tokenization of every field, and matching
  stays on folded forms anyway.

## D8. `pnpm docs:eval` options (owner)

**Decision.**

- **`--min-similarity <floors>`:** each entry is `default`, `none` or a number. Without the
  option the list is `default`.
  - `default` is `effectiveRelevanceFloor` for the run's configuration and instruction
    (`--query-instruction`, `--no-query-instruction`).
  - Its variant is `hybrid@default`. Its summary carries the resolved `minSimilarity` and
    `source`.
- **`--no-prefix`:** the `lexical` and hybrid variants run without prefix matching. `context` is
  unaffected.
- **`before` variant, always run:** hybrid with no floor and no prefix. Every question's JSON
  holds its top-10 ids next to the other variants. The text report lists the questions whose top
  10 differs between `before` and the first hybrid variant. It costs one more ranking per
  question and no extra embedding (the query is embedded once).
- **The report adds:**
  - `prefixMaxExpansions`;
  - the resolved floor and its source;
  - the elapsed ranking time of the `lexical` variant, so a `--no-prefix` run shows the cost;
  - the partial questions whose last word has no completion
    (`SearchEngine.lastWordCompletions` is empty), listed apart (Acceptance 4).
- The existing `falsePositives.*.withAny` is the "random strings with any result" figure. It is
  printed for `random`.

**Alternatives.**

- *`before` only with `--compare-before`:* rejected. Every report should compare, and the cost is
  small.
- *Declare in the question YAML whether a partial word starts a corpus word:* rejected. The
  declaration drifts with `docs/`, while the engine answers from the index the eval uses.

## D9. `docs/` stops quoting `zzzqqq` (owner)

**Decision.**

- `documentation-reader-search.md` describes the case without a literal nonsense string ("a
  query that matches nothing, such as a random string"). No other page under `docs/` quotes
  `zzzqqq`.
- `zzzqqq` is added to the hand-written random strings of `tools/docs/eval/questions-holdout.yaml`
  in the held-out extension, so every eval run checks Acceptance 1.
- The eval report notes that a nonsense example quoted under `docs/` becomes a corpus word.

**Alternative.** *Keep the docs and use another string in the acceptance criteria:* rejected by
the owner. The issue's own example would keep returning a document in this repository.

**Consequences.** `ux.md` Copy and `overview.md` Affected Areas are changed accordingly.
Acceptance 1 and 8 stay as written.

## D10. Excerpts unchanged

**Decision.** Excerpts stay as they are (`excerpt.ts`, `result.ts`). A document found through a
completion has `wordMatch: true`, so its excerpt is computed and marked by the existing rule.

**Consequence, accepted.** That rule matches two words sharing `max(4, shorter − 2)` leading
letters, so a `commi` excerpt can also mark `command` or `common`. A typed `commit` does the same
today. Narrowing the marks to the completions is not part of this change.

## D11. Status and contracts

**Decision.**

- `DocsStatus` gains the optional `relevanceFloor` union of `backend.md`.
- `semanticStatus` sets it when `docs.search.semantic` is enabled and `ai.embeddings` is
  configured, whether or not the endpoint is reachable.
- The text report prints `relevance floor: …` right before `search mode:`.
- The search contracts change their descriptions only.

**Alternative.** *A status endpoint in the Runtime:* rejected. ADR 0022 has none, and the
Specification keeps the floor out of search output.

## Reconciliation with the architecture

- **ADR 0021, section 5 (Ranking):** amended. The amendment records:
  1. the engine has an optional last-word prefix expansion
     (`SearchRequest.lastWordPrefix`). It is off by default, uses one merged BM25 term, has a
     consumer-chosen bound and does not complete index terms;
  2. the engine still has no default floor. A consumer may hold measured defaults per model and
     query instruction, as `@nevo/specflow-docs` does, and an explicit value wins.

  "So the engine has no default; the consumer configures it per model" becomes "the engine has no
  default; the consumer chooses it per model and instruction, configured or built in".
- **ADR 0020, section 3:** no amendment. `search`'s frontmatter ranking already differs from
  `find` (content fields, common terms). The CLI reference documents the prefix rule.
- **ADR 0022 and `architecture.runtime.workspace-documentation-corpus`:** unchanged. The Runtime
  keeps one `openDocsSearch` per corpus instance, and `wordMatch` still means "lexical".
- **Index identity (ADR 0021, section 6):** unchanged. Neither the floor nor prefix matching is
  persisted, and `CHUNKER_VERSION` does not change.

## Sequencing

The calibration discipline fixes the order of the work:

1. Engine prefix matching (D2, D3, D6), with its tests.
2. Consumer wiring: `rank`, the frontmatter prefix (D4, D5, D7), and the floor resolution with an
   injected table, status and contracts (D1, D11). The built-in table may stay empty until step 5.
3. Eval options and report fields (D8).
4. The held-out extension, `zzzqqq` included (D9), committed before any value is chosen.
5. Calibration with the local model. Then the table entry with the chosen value and the new
   report, and a re-run with `--min-similarity default`.
6. Documentation, the ADR 0021 amendment and the `docs/` literal removal (D9). Then
   `docs check`.

## Open questions

These stay open for the calibration step, not for this design:

1. **The default value.** It is chosen on the tuning set and checked on the extended held-out
   set (`overview.md`, Constraints). The previous report's 0.36 is only a starting point of the
   grid.
2. **Whether 15% holds.** If no value meets Acceptance 2 (at most about 15% generated strings with
   a vector-only result) and Acceptance 3 (at most 2 answerable questions lost per set) together,
   the report says so and the owner decides. The value is not stretched to fit.
