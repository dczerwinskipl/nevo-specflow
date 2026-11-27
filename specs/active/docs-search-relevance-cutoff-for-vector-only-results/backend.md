# Backend

The engine (`@nevo/ai-semantic-search`) gains an optional, product-neutral last-word prefix
matching. The documentation consumer (`@nevo/specflow-docs`) gains the built-in floor table, the
effective-floor resolution and prefix matching in its frontmatter ranking. `DocsStatus` reports the
floor. The HTTP and CLI search contracts keep their shape. The design and its alternatives are in
`decisions.md`; the behaviour the names below carry is required (`behaviour.md`).

## Contracts

### `@nevo/ai-semantic-search`

- **`SearchRequest`** gains an optional `lastWordPrefix?: { readonly maxExpansions: number }`.
  - Absent: BM25 ranks exactly as today. This is the engine default, so other consumers are
    unaffected.
  - Present: the BM25 ranking completes the query's last token as described in `behaviour.md`,
    Prefix matching rules 1 to 5:
    - the token has at least `PREFIX_MIN_CHARS` (4) code points;
    - it is not a term of the BM25 index;
    - its completions are the index terms it starts, at most `maxExpansions`, by document
      frequency (chunks), then term order;
    - the kept completions are scored as **one merged term** (`decisions.md`, D3). Per chunk, `tf`
      is the sum of the completions' frequencies and `df` is the number of chunks holding any of
      them. That term then has one idf and the usual BM25 saturation and length normalization.
  - `maxExpansions` must be a positive integer; otherwise `RangeError`, like `limit`.
- **`createBm25Index(...).search(query, options?)`** takes the same option. Next to its document
  frequency map, the index keeps a sorted term array, so a prefix range is found by binary search.
- **Exports:**
  - `PREFIX_MIN_CHARS`;
  - `lastWordPrefixCandidate(query): string | undefined`: the last token when it can be completed,
    so the consumer's frontmatter ranking applies the same candidate rule;
  - `selectCompletions(candidate, documentFrequency, maxExpansions): string[]`: at most
    `maxExpansions` completions from a vocabulary with frequencies;
  - `SearchEngine.lastWordCompletions(query, { maxExpansions }): readonly string[]`: the
    completions the BM25 ranking uses for this query, empty when there are none. Tests and the
    eval use it.
- **Unchanged:** `SearchVectors.minSimilarity`, its validation, and "no default in the engine".
  The doc comment no longer says there is no default anywhere; it says the consumer chooses one.
- **`UnitHit.lexical`** is `true` for a unit that a completion matched (it is in the BM25
  ranking).

### `@nevo/specflow-docs`

- **Floor table and resolution** (`src/embeddings/relevance-floor.ts`, proposed):

  ```ts
  /** Built-in relevance floors, each measured for one model and one exact query instruction. */
  export const BUILT_IN_RELEVANCE_FLOORS: readonly {
    readonly model: string;
    readonly queryInstruction: string;
    readonly minSimilarity: number;
    /** Repository path of the eval report it was measured in. */
    readonly report: string;
  }[];

  export type RelevanceFloor =
    | { readonly source: 'configured'; readonly minSimilarity: number }
    | { readonly source: 'default'; readonly minSimilarity: number }
    | { readonly source: 'none' };

  export function effectiveRelevanceFloor(
    settings: EmbeddingsSettings,
    table?: typeof BUILT_IN_RELEVANCE_FLOORS, // test seam; default BUILT_IN_RELEVANCE_FLOORS
  ): RelevanceFloor;
  ```

  - The resolution follows `behaviour.md`, Effective floor rules 1 to 3.
  - The `qwen3-embedding:0.6b` entry is added with the calibrated value and its report. Until then
    the table may be empty, and the resolution tests use their own table (`decisions.md`, D1).
  - `EmbeddingsSettings.minSimilarity` stays the configured value only. Its doc comment refers to
    the resolution.
- **`openDocsSearch`** sets `IndexVectors.minSimilarity` from `effectiveRelevanceFloor`, so
  `searchDocumentation`, `searchDocumentationWithLeftOut` (and with it the Runtime), and the eval
  share one resolution. The `minSimilarity` doc comment says it is the effective floor.
- **`rank`** passes `lastWordPrefix: { maxExpansions: PREFIX_MAX_EXPANSIONS }` to the engine and
  the same rule to `rankByContent`.
  - `PREFIX_MAX_EXPANSIONS = 16` (`src/search/search.ts`) is the one bound shared by both
    rankings (`decisions.md`, D4).
  - On `docs/`, 4-letter prefixes that are not words have up to 72 completions (p99 25), and
    5-letter ones have up to 38 (p99 16). `commi` has 17.
- **`rankByContent(records, query, limit, options?)`** gains the same prefix option
  (`decisions.md`, D7):
  - the candidate is `lastWordPrefixCandidate(query)`, unfolded;
  - it is a word, and is not completed, when its `foldEnglishPlural` form is a content-field term
    of `records`;
  - the vocabulary is the folded content-field terms of `records`. The completions are the terms
    that start with the unfolded candidate, counted by documents;
  - a completion that is a common term (`COMMON_TERM_DOCUMENT_FRACTION`) is dropped before the
    bound is applied;
  - a document matching any kept completion counts one matched term for the candidate, with each
    field's weight once.
  - `docs find` and `context` (`searchDocs`, `scoreDoc`) do not pass the option and are
    unchanged.
- **Excerpts** (`excerpt.ts`) are unchanged. Their prefix rule already marks every completion
  (`behaviour.md`, Prefix matching rule 8). `result.ts` keeps "no marks without `wordMatch`".
- **`semantic status`** (`src/semantic-index/status.ts`) adds the floor to the report and prints
  the `relevance floor:` line (`behaviour.md`, Reporting).

### `@nevo/specflow-contracts`

- **`DocsStatus`** (`src/docs/semantic-status.ts`) gains an optional field:

  ```ts
  relevanceFloor?: // present when semantic search is enabled and an endpoint is configured
    | { source: 'configured'; minSimilarity: number }
    | { source: 'default'; minSimilarity: number }
    | { source: 'none' }
  ```

  The field is additive and closed (`additionalProperties: false` per branch). `minSimilarity` is
  `>= 0` and `< 1`.
- **`DocsSearchResult` and `WorkspaceDocsSearch`** keep their shape. Only their descriptions
  change:
  - `proposalsLeftOut` is counted "with the same effective relevance floor (configured or
    built-in)";
  - "fewer than `limit`, or none" applies with a configured or built-in floor.

### Runtime (`packages/specflow-runtime`)

- `corpus-instance.ts` keeps calling `openDocsSearch` with the configuration it was started with,
  so the effective floor is resolved once per corpus instance.
- No route, schema or status endpoint changes.

### `tools/docs` (`pnpm docs:eval`)

The options were decided by the owner (`decisions.md`, D8).

- **`--min-similarity`** accepts `default` next to `none` and numbers:
  - `default` is the effective floor of the configuration and instruction of the run (configured,
    else built-in, else none);
  - without the option, the list is `default`, and its variant is named `hybrid@default`. Its
    summary carries the resolved `minSimilarity` and `source`;
  - `none` runs without a floor.
- **`--no-prefix`** runs the `lexical` and hybrid variants without prefix matching.
- **A `before` variant always runs.** It is hybrid with no floor and no prefix, which is the
  behaviour before this change.
  - The JSON report holds, per question, the top-10 ids of `before` next to the other variants.
  - The text report lists the questions whose top 10 differs between `before` and the first
    hybrid variant.
  - It adds one ranking per question and no embedding.
- **The report states:**
  - `prefixMaxExpansions`;
  - the effective floor and its source;
  - the rates of `overview.md`, Acceptance 2 and 3;
  - generated random strings with **any** result (word matches included), so that noise from
    prefix matching is visible. This is the existing `falsePositives.random.withAny`. It is
    reported, not a pass/fail bar;
  - partial words that start no corpus word, apart (`overview.md`, Acceptance 4). These are the
    `partial` questions whose `lastWordCompletions` is empty;
  - the elapsed ranking time of the `lexical` variant, so a `--no-prefix` run shows the cost of
    prefix matching.
- **Question sets:**
  - `tools/docs/eval/questions-holdout.yaml` gains new held-out questions:
    - partial words of both kinds (they start a corpus word, or they do not);
    - typos;
    - near-domain questions without an answer;
    - `zzzqqq` among the hand-written random strings (`decisions.md`, D9);
  - they are committed **before** the value is chosen; the report names that commit;
  - `questions.yaml` stays the tuning set.

## Data and ownership

- **Floor table:** owned by `@nevo/specflow-docs`, which knows models as configuration. The engine
  knows no model names and has no default floor (ADR 0021 stays true; its amendment records the
  table in the consumer and the prefix option in the engine).
- **Measurements:** each table entry is backed by a committed report under
  `tools/docs/eval/reports/`. A new entry or value needs a new report.
- **No persistence:** the floor and the prefix option are read-time only. The index manifest,
  vectors, chunk cache and `CHUNKER_VERSION` do not change, so no rebuild or re-chunk is needed.
- **Configuration:** the keys stay the same (`ai.embeddings.minSimilarity`,
  `ai.embeddings.queryInstruction`). Nothing is added to this repository's committed
  `.nevo/config.yaml`.

## Invariants

1. **One resolution:** for one configuration, the CLI search, the Runtime search, its
   `proposalsLeftOut`, the eval's `default` and `semantic status` report and use the same floor.
2. **Explicit wins:** an explicit `minSimilarity`, including `0`, is never replaced by the table.
3. **Exact pair:** the table applies only to an exact `model` and `queryInstruction` pair.
4. **Floor is vectors only:** the floor applies only to vector matches, before fusion. It never
   applies to BM25 or frontmatter matches, including completions, and never to fused scores.
5. **Engine default unchanged:** without `lastWordPrefix`, the engine's BM25 ranking is
   byte-for-byte the same as today. Existing engine tests pass unchanged.
6. **Complete words untouched:** a query whose last token is a word of a ranking's vocabulary is
   ranked by that ranking exactly as without the option.
7. **Bounded prefix:** a prefix contributes at most one query term's weight and at most
   `PREFIX_MAX_EXPANSIONS` completions.
8. **Contracts:** the HTTP contract is unchanged, and the `DocsStatus` change is additive.

## Errors and recovery

- **No new failure modes:**
  - the floor's resolution cannot fail;
  - a table entry that would be invalid is caught by a unit test over the table (`0 <= value < 1`,
    unique `model` and `queryInstruction` pairs, an existing `report` path);
  - prefix matching never fails a search.
- **Configuration validation is unchanged:** `minSimilarity` outside `[0, 1)` is still a
  `DocsConfigError` (exit 1).
- **Too strict a default:** a user who finds the built-in floor too strict sets
  `minSimilarity` (for example `0` or a lower value). The configuration reference says so, and
  `semantic status` shows the source.
- **Runtime restart:** the Runtime needs a restart after a model, instruction or floor change, as
  today. The configuration reference keeps that note.

## Verification

- **`@nevo/ai-semantic-search`** unit tests with small fixtures (`ranking.test.ts`,
  `search.test.ts`):
  - a candidate of at least four characters only, and only the last token;
  - no completion for a vocabulary term;
  - the `maxExpansions` bound and its order;
  - merged-term scoring: one idf from the chunks holding any completion, summed `tf`, no sum of
    scores over completions;
  - `UnitHit.lexical` for a completion;
  - no change without the option;
  - `RangeError` for an invalid `maxExpansions`.
- **`@nevo/specflow-docs`** tests with fake embeddings:
  - `effectiveRelevanceFloor` over configured, default and none, including `0`, another model,
    no instruction, and an instruction differing by whitespace;
  - the table check;
  - `openDocsSearch` passes the effective floor;
  - `search.test.ts` covers `behaviour.md`, Acceptance scenarios 1 to 10;
  - `semantic status` text and `--json` (scenario 12);
  - the `docs-configuration` tests stay green.
- **Runtime:** a corpus-instance or route test for a nonsense query with the default pair and
  fake vectors below the floor: `mode: hybrid`, `results: []`, `proposalsLeftOut: 0` (scenario
  11).
- **Contracts:** schema tests for the new `DocsStatus.relevanceFloor` branches.
- **Calibration** (manual, local model; `overview.md`, Acceptance 1 to 5):
  1. extend and commit the held-out set;
  2. run `pnpm docs:semantic index`;
  3. for seeds 7001, 7002 and 7003 and both sets, run `pnpm docs:eval --json --random 150 --random-seed <seed> --min-similarity none,<grid>`
     with the Qwen3 instruction and prefix on. The `before` variant is the baseline;
  4. choose the value, put it in the table, then re-run with `--min-similarity default` to
     confirm;
  5. commit the report.
- **Checks:** `pnpm` lint, typecheck and test for the affected packages, and
  `nevo-specflow docs check`.
