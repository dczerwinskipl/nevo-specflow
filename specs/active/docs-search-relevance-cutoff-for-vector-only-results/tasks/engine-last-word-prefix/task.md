# Engine: optional last-word prefix matching in BM25

## Goal

`@nevo/ai-semantic-search` can complete a cut-short last query word in its BM25 ranking, when the
consumer asks for it. Without the option, every ranking is byte-for-byte today's.

Design: `decisions.md` D2, D3, D6. Contract: `backend.md`, Contracts > `@nevo/ai-semantic-search`.
Rules: `behaviour.md`, Prefix matching rules 1 to 5 and 7.

## Scope

- `SearchRequest.lastWordPrefix?: { readonly maxExpansions: number }`. A `maxExpansions` that is
  not a positive integer throws `RangeError`, like `limit`.
- `createBm25Index(...).search(query, options?)` takes the same option. The index keeps a sorted
  term array next to `documentFrequency`, and finds a prefix range by binary search (no vocabulary
  scan).
- Exports:
  - `PREFIX_MIN_CHARS = 4`;
  - `lastWordPrefixCandidate(query)`: the last `tokenize` token with at least 4 code points
    (`[...token].length`), else `undefined`;
  - `selectCompletions(candidate, documentFrequency, maxExpansions)`: terms that start with the
    candidate and are longer, by document frequency descending, ties in code-unit order, at most
    `maxExpansions`;
  - `SearchEngine.lastWordCompletions(query, { maxExpansions })`: the completions the BM25 ranking
    uses for that query, empty when there are none.
- Merged-term scoring (D3): for the kept completions `C`, per chunk `tf_C = Σ tf_c`; `df_C` is the
  number of chunks with `tf_C > 0`; one `idf_C`; the usual saturation and length normalization.
  No candidate (short last token, or the token is an index term) means today's term list and
  arithmetic.
- `UnitHit.lexical` is `true` for a unit that a completion matched.
- The `SearchVectors.minSimilarity` doc comment says the consumer chooses the default. There is
  still no default in the engine.

Out of scope: any consumer wiring (`@nevo/specflow-docs`), and the bound's value.

## Done when

Unit tests with small fixtures in `src/ranking/ranking.test.ts` and `src/search/search.test.ts`
cover:

- only the last token is a candidate, and only with at least 4 code points (`com` is not; a
  non-BMP letter counts once);
- no completion when the candidate is an index term, and the ranking then equals the ranking
  without the option;
- the `maxExpansions` bound and its order (frequency, then code-unit order);
- merged scoring: one idf from the chunks holding any completion, summed `tf`, and not a sum of
  per-completion scores. A chunk with five completions does not outrank, by the prefix alone, a
  chunk matching two other query words whose idf sum exceeds `idf_C · (k1 + 1)` (the test states
  this condition; `behaviour.md`, Acceptance scenario 8);
- `UnitHit.lexical` for a completion match;
- `RangeError` for `maxExpansions` of `0`, a negative value or a fraction;
- `lastWordCompletions` agrees with the ranking.

Existing engine tests pass unchanged (`backend.md`, Invariant 5). `pnpm` lint, typecheck and test
pass for `@nevo/ai-semantic-search`.
