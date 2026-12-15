# Nevo SpecFlow agent bootstrap

Nevo agent profiles are defined under `.nevo/agents/definitions/`. Provider-specific skills under `.claude/skills/` and `.agents/skills/` are generated projections and are not sources of truth.

A profile declares which selection modes it supports. Selection policy belongs to the current invocation or execution context, not to the profile itself:

- `explicit` — a user, workflow, or orchestrator names the profile;
- `automatic` — the caller/provider may choose an eligible profile from the task context when automatic selection is enabled for that invocation.

Automatic selection is a routing decision made before a profile becomes active. Once a profile is active for an invocation, do not switch profiles merely because later task wording resembles another profile. Deterministic workflow steps may always bind a profile explicitly when the profile supports `explicit`.

When the selected profile declares `knowledge.required`, load those exact stable document IDs first. Generated provider projections include the corresponding `pnpm docs:get ...` command.

When repository rules may affect the work beyond that required baseline, identify the technologies and activities involved and query the documentation index with all relevant terms together, for example:

```bash
pnpm docs:find react git testing
```

`docs:find` is deterministic lexical OR search: every document matching at least one query term is returned unless an explicit `--limit` is supplied. Inspect the result metadata and load the documents that apply to the current work. Use exact stable IDs when a profile, workflow, or another document gives them explicitly:

```bash
pnpm docs:get engineering.repository.git-workflow engineering.shared.testing
```

Route natural-language questions, and questions whose repository vocabulary you do not know, to `docs:search`; use `docs:find` for known terms and taxonomy filters. Pick the applicable documents from the result metadata and section excerpts and read them before relying on them: whole documents with `docs:get --content <id...>`, and `reference` documents by their matching sections as `<id>#<sectionId>` references in the same `docs:get --content` call (`docs:search` ends with a `read all:` line, one such command for its results). `read all` reads at most the best-matching sections of `reference` documents and does not guarantee every dependent rule: read the whole document (`docs:get --content <id>`) before changing an API contract or whenever completeness matters. Each `docs:search` result states its `mode` (`hybrid`, or `lexical` with a `reason`), so there is no need to check semantic search status first:

```bash
pnpm docs:search "how are document commits owned by the engine"
```

`docs:get` fails closed for `deprecated` and `superseded` documents. Replace an inactive ID with its current authoritative successor before continuing.

Verification is Linux-first: on a Windows or macOS host run only unit tests and the single new or changed test case, and run real-Git files and package suites on Linux (`tools/dev/linux-test.sh`) or leave them to CI (`engineering.shared.testing`, `engineering.repository.local-setup`). An orchestrator writing briefs for other agents passes this rule on instead of asking for whole files or repeated runs on the host.

Do not infer repository-specific rules when no matching documentation exists. Prefer the authoritative document over duplicated guidance in prompts or generated skills.

For UI implementation or visual review involving materials, overlays, drawers, or appearance tokens, read `design-system.implementation.theming` before proposing or making changes. Preserve the approved appearance unless the owner explicitly approves a visual change; do not treat intentional Glass translucency as a defect.

When the user requests an end-to-end screen design or delivery process, select `nevo-agents:screen-coordinator` for the coordinating invocation. The coordinator owns scope and handoffs; specialist profiles retain their own responsibilities. The profile does not itself provide agent spawning or automatic session switching.

## Working in a new Specification worktree

A SpecFlow agent step works in a worktree freshly checked out from Git: it has no `node_modules` and no build output. Prepare it before running checks, and verify Linux-first as above:

1. Install: `pnpm install --frozen-lockfile --offline`; if the lockfile changed and the offline store lacks a package, `pnpm install --frozen-lockfile --prefer-offline`.
2. Build the packages the changed package depends on before typecheck: `pnpm turbo run build --filter=<pkg>^...` (for example `--filter=@nevo/specflow-runtime^...`).
3. Check the documentation with `pnpm docs:check`.
4. Implement: on the host, run the changed tests and the changed package's unit tests (never its real-Git files or whole suites, see above), its typecheck and lint.
5. Review: run the real-Git test files of the change on the committed attempt with `tools/dev/linux-test.sh`, or state that they are left to CI.
6. Report every check with its command and one outcome: passed, failed, not run (with the reason), or deliberately left to CI. A review keeps the four apart and never counts "not run" or "left to CI" as passed.
