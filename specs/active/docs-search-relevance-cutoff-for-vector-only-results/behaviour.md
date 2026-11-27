# Behaviour

What documentation search does for a caller (the CLI `nevo-specflow docs search`, the Runtime
workspace search behind the reader, `pnpm docs:eval`) once this change is in. "Floor" means the
relevance floor on the raw cosine similarity of vector-only candidates (`minSimilarity`). "Prefix
matching" means the completion of a cut-short last query word.

## Scenarios

### S1: Nonsense query with the measured local model and no floor configured

The endpoint is `qwen3-embedding:0.6b`, with `queryInstruction` set to the Qwen3 line and no
`minSimilarity` in either configuration file.

1. A caller searches `zzzqqq`.
2. No section's words match, and `zzzqqq` starts no corpus word. The documentation does not
   quote it (`decisions.md`, D9).
3. The built-in default floor for this model and instruction drops every vector match below it.
4. The answer is `mode: hybrid` with no results. The CLI prints `mode: hybrid` and
   `(no documents match "zzzqqq")`, as it does today for any empty answer, and no `read all:`
   line. The reader shows "No matching documents".

### S2: Real question

1. A caller searches `What is the commit message format?` with the same setup.
2. Word matches are kept whatever their similarity. Vector matches at or above the floor are
   fused as before.
3. The expected document stays in the top 10.

### S3: Cut-short last word

1. A caller searches `commi`. It has four or more letters and is not a word of the documentation.
2. The section ranking and the frontmatter ranking also match the words `commi` starts (`commit`,
   `commits`, `committed`, …), up to the expansion bound.
3. The documents found that way have `wordMatch: true`, and the excerpt marks the completed word
   (`commit`). The floor does not drop them.
4. The same happens in lexical mode, for example with `--no-refresh` on a stale index.

### S4: Complete last word

1. A caller searches `jak napisać commit`. `commit` is a word of the documentation, so it is not
   completed.
2. The rankings are exactly those before this change. Only the floor, when one applies, removes
   vector-only candidates.

### S5: Partial word in another language

1. A caller searches `autoryz`. No word of the English documentation starts with it, so prefix
   matching adds nothing.
2. Only vector matches at or above the floor are returned. With the default floor that may be
   none. The eval report lists this case apart (see `overview.md`, Acceptance 4).

### S6: Another model, or the same model with another or no instruction

1. The configured pair is not in the built-in table, for example `nomic-embed-text`, or
   `qwen3-embedding:0.6b` without `queryInstruction`.
2. No floor applies, as before this change: hybrid search fills the limit with its nearest
   sections by meaning.
3. `semantic status` says `relevance floor: none`.

### S7: Explicit floor

1. A user sets `ai.embeddings.minSimilarity: 0.30`, or `0` to switch the floor off, in the project
   or the local configuration file.
2. That value is used for every model and instruction, and the built-in default is ignored.
3. `semantic status` says `relevance floor: 0.30 (configured)`, or `0 (configured)`.

### S8: Proposals with the floor

1. A reader search leaves proposals out (the default).
2. `proposalsLeftOut` is the number of proposals in the top `limit` of the same query run with
   proposals included, with the same effective floor and prefix matching.
3. When nothing current passes but proposals do, the reader shows "Only proposals match".

### S9: Checking which floor applies

1. A user runs `nevo-specflow docs semantic status`.
2. With semantic search enabled and an endpoint configured, the report names the effective floor
   and its source, before the `search mode:` line. With `--json`, the `DocsStatus` object carries
   the same.

## Rules

### Effective floor

1. When `ai.embeddings.minSimilarity` is set (in the local or the project file, the local value
   winning per key as today), it is the floor, whatever the model.
2. Otherwise the built-in default applies when the resolved `model` and `queryInstruction` both
   equal an entry of the built-in table **exactly**: the same string, character for character,
   including the instruction's line break and trailing space. Other keys (`baseUrl`, `spaceId`,
   `protocol`, `dimensions`) do not take part.
3. Otherwise there is no floor: every vector match with a positive similarity is fused, as today.
4. The first table entry is `qwen3-embedding:0.6b` with
   `Instruct: Given a web search query, retrieve relevant passages that answer the query\nQuery: `.
   Its value comes from the recalibration in this change. Each entry names the eval report it was
   measured in.
5. **Same floor everywhere:** the CLI search, the Runtime search, its `proposalsLeftOut`, the
   eval and `semantic status` use the same effective floor and resolve it the same way.
6. **When it is read:** the CLI resolves it on every command. The Runtime resolves it from the
   configuration it was started with, as for `minSimilarity` today.
7. **Not part of the index identity:** neither the floor nor its source triggers a rebuild.
8. **Word matches stay:** the floor never removes a section the BM25 ranking holds or a document
   the frontmatter ranking holds, including matches made by prefix matching.

### Prefix matching

1. Words are the shared tokenizer's tokens (NFKD, diacritics removed, lower-cased, folded letters,
   letter/digit runs).
2. Only the **last token** of the query is a prefix candidate, and only when it has **at least
   four characters** (code points, letters or digits). A single-word query is its own last word.
3. A ranking completes the candidate only when it is **not a word of that ranking's corpus**:
   - the section ranking: not a token of any chunk's heading path or text in the index, proposals
     included. The proposal filter then removes proposal sections, as it does for every BM25 match
     today;
   - the frontmatter ranking: its plural-folded form is not a term of the content fields of the
     documents it ranks (the searched documents, without proposals unless they are included).
4. **Completions:** the corpus words that start with the candidate as typed (not folded) and are
   longer than it. When there are more than the bound, the ranking keeps the ones in the most BM25
   documents (chunks) or, for the frontmatter ranking, documents, with ties broken by word order.
   The bound is `PREFIX_MAX_EXPANSIONS` = 16, shared by both rankings (`decisions.md`, D4). The
   eval report states it.
5. **Weight:** the candidate stays one query word. The section ranking scores it as one merged
   term (`decisions.md`, D3):
   - its frequency in a chunk is the sum of its completions' frequencies;
   - its document frequency is the number of chunks holding any of them.

   A prefix therefore saturates like one word and adds at most one query word's weight. In the
   frontmatter ranking it counts as one matched term, with each field's weight once.
6. **Common terms:** the frontmatter ranking ignores a completion that is a common term, the same
   as it ignores a query term.
7. **What it counts as:** a section or document matched only by a completion is a word match. It
   sets `wordMatch: true`, and the floor does not drop it.
8. **Excerpts:** the excerpt anchors on and marks the completed word in `snippetMatches`. The
   current excerpt rule (a long common prefix of at least four letters) already matches every
   completion, so the visible marking rule does not change.
9. **Both modes:** prefix matching applies in hybrid and lexical mode, in the CLI, in the Runtime
   and in the eval.
10. **`find` and `context` are unchanged.**

### Reporting

1. `semantic status` has a `relevance floor:` line with one of three values:
   - `relevance floor: <value> (configured)`;
   - `relevance floor: <value> (built-in default for <model> with its query instruction)`;
   - `relevance floor: none (no built-in default for <model>; set ai.embeddings.minSimilarity, see
     choosing a cutoff)`. This form is used with a model outside the table or another instruction.
2. The line is shown only when semantic search is enabled and an endpoint is configured.
3. `--json` adds the same information to `DocsStatus` (see `backend.md`).
4. `docs search` (text and `--json`) and the HTTP search do not show the floor.

## Edge cases

| Case | Behaviour |
| --- | --- |
| Last token has three characters or fewer (`com`, `a`) | No completion. |
| Last token is a corpus word (`task`, `spec`, `test`) | No completion in that ranking; the ranking is as before. |
| Last token completes nothing (`autoryz`, `asdfghjkl`) | No change; only words and vectors at or above the floor. |
| A prefix has more completions than the bound (`conf`: 39 on `docs/`) | Only the 16 most frequent completions are used. |
| Last token is a word in one ranking only (in a heading but in no frontmatter) | Only the ranking that lacks it completes it. |
| Query of only short tokens or only punctuation (`!!!???###`) | No tokens or no candidate. Hybrid with the default floor returns no results unless a vector match passes it. |
| Query with words before a cut-short last word (`format commi`) | `format` matches exactly; `commi` is completed. |
| `minSimilarity: 0` configured | No floor (positive similarities only), source "configured"; the default is not used. |
| `queryInstruction` differs by whitespace (no trailing space) | Not an exact match: no default floor. |
| The model or instruction changes while the Runtime runs | The Runtime keeps the floor it resolved at start until it is restarted. |
| Lexical answer (endpoint down, index building) | No vectors, so the floor does not apply; prefix matching still applies; an empty answer shows the empty state. |
| Eval with `--query-instruction` or `--no-query-instruction` | The default is resolved from the instruction of that run. |
| A word is only in proposals, and proposals are excluded | Section ranking: that word is still a corpus word, and its completions still count, but proposal sections are filtered out after matching, so it finds nothing current. Frontmatter ranking: only the searched documents count. |

## Acceptance scenarios

Fixtures with fake embeddings unless stated otherwise. The calibration scenarios (the default's
value, the rates) are in `overview.md`, Acceptance 1 to 5, measured with the local model.

1. **Default floor applies.** Configured model and instruction equal a table entry, and no
   `minSimilarity` is set. A fixture section with a vector-only similarity just below the entry's
   floor is not returned. One exactly at it is returned.
2. **No default for other pairs.** Another model, the same model without an instruction, or the
   instruction differing by one character: the section below that floor is returned (no floor).
3. **Explicit value wins.** The table pair with `minSimilarity: 0` returns the section below the
   default floor. With `minSimilarity: 0.9`, a section at 0.8 is not returned.
4. **Word matches survive.** A section matching the query's words with a similarity below the
   floor is returned with `wordMatch: true`.
5. **Prefix completion.** The fixture corpus has `commit` and `commits` and no `commi`. Searching
   `commi` returns their documents with `wordMatch: true` and a `snippetMatches` range over the
   completed word, in hybrid mode with a floor above every vector similarity, and in lexical mode.
6. **No completion of corpus words or short tokens.** With `task` and `tasks` in the corpus,
   `task` ranks exactly as without prefix matching. `com` completes nothing.
7. **Only the last word.** `commi format` completes nothing (`commi` is not last). `format
   commi` completes `commi`.
8. **Bound and weight.** A prefix with more completions than the bound uses only the most frequent
   ones. A section containing five completions of the prefix does not outrank, by that prefix
   alone, a section that matches two different query words.
9. **Frontmatter.** A document whose only match is a completion in its `title` or `tags` is found
   by the frontmatter ranking and has `wordMatch: true`. A completion that is a common term is
   ignored.
10. **Proposals count with the floor.** A proposal below the floor is not counted in
    `proposalsLeftOut`, and a proposal above it is. When only proposals pass, the result is empty
    and `proposalsLeftOut > 0`.
11. **Runtime empty answer.** The Runtime search for a nonsense query, with the default pair
    configured and fake vectors below the floor, answers `mode: hybrid`, `results: []` and
    `proposalsLeftOut: 0`.
12. **Status.** `semantic status` text and `--json` show:
    - `configured` with the value when `minSimilarity` is set;
    - `default` with the value for the table pair;
    - `none` otherwise;
    - no floor line when semantic search is disabled or no endpoint is configured.
