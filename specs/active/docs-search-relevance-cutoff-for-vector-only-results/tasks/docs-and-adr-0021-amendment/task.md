# Document the default floor and prefix matching; amend ADR 0021

## Goal

The repository documentation states the built-in floor, where it comes from, and prefix matching.
For a known model, it no longer says that hybrid search always fills the limit. ADR 0021 records
the engine option and the consumer-held defaults.

Requirements: `overview.md`, Affected Areas > Docs and Acceptance 11; `ux.md`, Copy;
`decisions.md`, Reconciliation with the architecture, D9, D10.

## Scope

- `docs/reference/configuration/documentation-and-embeddings.md`:
  - the built-in default table (model, exact instruction, value, report);
  - the resolution order (explicit, including `0`, wins; exact pair; otherwise none);
  - replace the "no default" text;
  - how to loosen a too-strict default;
  - the Runtime restart note stays.
- `docs/reference/cli/nevo-specflow-docs.md`: the relevance cutoff (configured or built in), the
  `relevance floor:` status line, and that a completed last word is a word match. It also states
  the ranking-words rule: last word only, at least 4 characters, not a corpus word, up to 16
  completions, one term's weight.
- `docs/reference/api/workspace-docs.md`: the `proposalsLeftOut` and "fewer than `limit`, or none"
  wording, with the configured or built-in floor.
- ADR 0021, section 5: the amendment of `decisions.md`, Reconciliation:
  - the optional `SearchRequest.lastWordPrefix`: off by default, one merged term, bound chosen by
    the consumer, no completion of index terms;
  - no engine default; measured defaults per model and instruction may live in the consumer, and
    an explicit value wins.
- `docs/product/specflow/ui/documentation-reader-search.md`:
  - Semantic-only matches becomes the `ux.md` Copy paragraph, with no literal nonsense string;
  - Empty states: "a relevance cutoff, configured or built in";
  - the excerpt marks note on completed words (`commi` → `commit`).
- `docs/engineering/repository/local-setup.md`: drop the manual `minSimilarity` line for qwen3.
  The instruction stays a separate opt-in.
- `docs/ideas/semantic-docs/search-quality.md`: record this stage and link the new report.
- Frontmatter (`read when`, summaries) updated where the content changed.

## Done when

- No page under `docs/` says that hybrid search always returns or fills the limit for a model in
  the table, and `rg zzzqqq docs/` finds nothing.
- `nevo-specflow docs check` passes.
- A final full `pnpm` lint, typecheck and test run over the affected packages passes
  (`@nevo/ai-semantic-search`, `@nevo/specflow-docs`, `@nevo/specflow-contracts`,
  `@nevo/specflow-runtime`, `@nevo/specflow-ui`, `tools/docs`). This is Acceptance 11.
