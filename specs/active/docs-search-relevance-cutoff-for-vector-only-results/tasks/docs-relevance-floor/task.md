# Docs: effective relevance floor, status and contracts

## Goal

Every documentation search resolves one effective floor: the configured `minSimilarity`, else a
built-in default for an exact model and query instruction pair, else none. `semantic status`
reports that floor and its source. The built-in table may stay empty here. The calibration Task adds
the `qwen3-embedding:0.6b` entry.

Design: `decisions.md` D1, D11. Contract: `backend.md`, `@nevo/specflow-docs` (Floor table and
resolution, `openDocsSearch`, `semantic status`), `@nevo/specflow-contracts`, Runtime. Rules:
`behaviour.md`, Effective floor and Reporting.

## Scope

- `packages/specflow-docs/src/embeddings/relevance-floor.ts`: `BUILT_IN_RELEVANCE_FLOORS`
  (`model`, `queryInstruction`, `minSimilarity`, `report`), `RelevanceFloor`, and
  `effectiveRelevanceFloor(settings, table = BUILT_IN_RELEVANCE_FLOORS)`:
  - a configured value wins, including `0`;
  - otherwise the model and instruction must match exactly (plain string compare, no trim);
  - otherwise `none`.
- `EmbeddingsSettings.minSimilarity` keeps the configured value only. Its doc comment points to the
  resolution.
- `openDocsSearch` sets `IndexVectors.minSimilarity` from `effectiveRelevanceFloor`, so
  `searchDocumentation`, `searchDocumentationWithLeftOut` (Runtime) and the eval share it. The doc
  comment says it is the effective floor.
- `@nevo/specflow-contracts` `DocsStatus.relevanceFloor?`: a closed union (`configured` / `default`
  with `minSimilarity` in `[0, 1)`, or `none`). Only the descriptions of `DocsSearchResult` and
  `WorkspaceDocsSearch` change: `proposalsLeftOut` and "fewer than `limit`, or none" apply with
  the configured or built-in floor.
- `src/semantic-index/status.ts`:
  - set `relevanceFloor` when `docs.search.semantic` is enabled and `ai.embeddings` is configured,
    whether or not the endpoint is reachable;
  - print `relevance floor: …` right before `search mode:`, in the three wordings of
    `behaviour.md`, Reporting rule 1.
- Runtime `corpus-instance.ts` needs no code change (it already calls `openDocsSearch` once per
  instance). It gets a test.

Out of scope: prefix matching, the table's real entry, user documentation.

## Done when

- `effectiveRelevanceFloor` unit tests use an injected table and cover: configured (including
  `0`), default, another model, the same model with no instruction, an instruction differing by
  whitespace or one character, and other keys (`baseUrl`, `dimensions`) not taking part.
- A table check test runs over `BUILT_IN_RELEVANCE_FLOORS`: `0 <= value < 1`, unique pairs, and an
  existing `report` path. It passes with an empty table too.
- `search.test.ts` with fake embeddings and an injected or test table covers `behaviour.md`,
  Acceptance scenarios 1 to 4 and 10. `openDocsSearch` is shown to pass the effective floor.
- A Runtime corpus-instance or route test: a nonsense query, the default pair configured, and fake
  vectors below the floor answer `mode: hybrid`, `results: []`, `proposalsLeftOut: 0` (scenario
  11).
- `semantic status` text and `--json` tests cover `configured`, `default` and `none`, and no line
  when semantic search is disabled or no endpoint is configured (scenario 12).
- Contract schema tests cover each `relevanceFloor` branch and reject extra properties and values
  outside `[0, 1)`.
- The `docs-configuration` tests stay green unchanged. `pnpm` lint, typecheck and test pass for
  `@nevo/specflow-docs`, `@nevo/specflow-contracts` and `@nevo/specflow-runtime`.
