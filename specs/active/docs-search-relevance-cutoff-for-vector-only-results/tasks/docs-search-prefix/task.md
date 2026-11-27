# Docs search: prefix matching in both rankings

## Goal

`docs search` (CLI, Runtime, eval) completes a cut-short last word in the section ranking and in
the frontmatter ranking, in hybrid and lexical mode, with one shared bound. Matches made this way
are word matches. `find` and `context` stay unchanged.

Design: `decisions.md` D2 (consumer side), D4, D5, D7, D10. Contract: `backend.md`,
`@nevo/specflow-docs` (`rank`, `rankByContent`, Excerpts). Rules: `behaviour.md`, Prefix matching.

## Scope

- `packages/specflow-docs/src/search/search.ts`: `PREFIX_MAX_EXPANSIONS = 16`. `rank` passes
  `lastWordPrefix: { maxExpansions: PREFIX_MAX_EXPANSIONS }` to the engine and the same option to
  `rankByContent`.
- `rankByContent(records, query, limit, options?)` (`src/frontmatter/frontmatter-search.ts`):
  - the candidate is `lastWordPrefixCandidate(query)`, unfolded;
  - no completion when `foldEnglishPlural(candidate)` is a content-field term of `records`;
  - completions are folded content-field terms that start with the unfolded candidate and differ
    from it;
  - common terms (`COMMON_TERM_DOCUMENT_FRACTION`) are dropped before the bound, then the most
    documents win, ties in term order;
  - a field holding any kept completion satisfies the candidate once in `matchedTerms`, with that
    field's weight once.
- `searchDocs` / `scoreDoc` (`find`, `context`) do not pass the option.
- Excerpts (`excerpt.ts`, `result.ts`) stay unchanged. This Task adds tests only, to show that
  completions are marked.

Out of scope: the floor, the eval, documentation.

## Done when

`search.test.ts` (and `frontmatter-search` tests where they live), with fake embeddings, covers
`behaviour.md`, Acceptance scenarios 5 to 9:

- `commi` over a fixture with `commit` and `commits` finds their documents with
  `wordMatch: true` and a `snippetMatches` range over the completed word. This holds in hybrid
  mode with a floor above every vector similarity, and in lexical mode;
- `task` with `task` and `tasks` in the corpus ranks exactly as without the option, and `com`
  completes nothing;
- `commi format` completes nothing, while `format commi` completes `commi`;
- the bound keeps the most frequent completions, and a prefix weighs no more than one query word;
- a document matched only through a completion in `title` or `tags` is found with
  `wordMatch: true`, and a completion that is a common term is ignored;
- a word present in one ranking's vocabulary only is completed by the other ranking only;
- `find` and `context` results for a cut-short word are unchanged.

A rough timing check on this repository's `docs/` (`docs search` with and without prefix
matching) shows no measurable slowdown (`overview.md`, Constraints). Note the figures in the Task
result. `pnpm` lint, typecheck and test pass for `@nevo/specflow-docs`.
