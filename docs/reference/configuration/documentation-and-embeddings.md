---
id: reference.configuration.documentation-and-embeddings
type: reference
title: Documentation and embeddings configuration
status: current
scope: specflow
areas: [configuration, docs, ai, security]
read_when:
  - configuring the documentation root, taxonomy, proposal or excluded paths of a project
  - writing or validating a docs/docs.yaml documentation settings file
  - using the docs commands in a project that is not initialized (documentation-only configuration)
  - enabling semantic documentation search or configuring an embedding endpoint
  - changing the semantic search step of nevo-specflow init
  - diagnosing a docs or ai.embeddings configuration error
  - choosing a relevance cutoff (minSimilarity) for semantic search results
  - configuring optional verification of vector-only search results with ai.reranking
summary: >
  The docs namespace (root, search.semantic), the documentation settings file <docs.root>/docs.yaml
  (taxonomy, proposals, exclude) and the ai.embeddings endpoint (baseUrl, model, optional
  protocol, spaceId, dimensions, apiKeyEnv, queryInstruction, minSimilarity, batchSize, timeoutMs): which file
  holds them, how they merge, their validation and defaults, optional ai.reranking candidate
  verification, and documentation-only configuration.
related:
  - adr.0020-documentation-discovery-is-a-product-capability
  - adr.0021-product-neutral-ai-semantic-search-engine
  - architecture.runtime.configuration
  - reference.cli.nevo-specflow-docs
---

# Documentation and embeddings configuration

The documentation capability (`@nevo/specflow-docs`,
[ADR 0020](../../architecture/decisions/0020-documentation-discovery-is-a-product-capability.md))
owns the configuration namespaces `docs`, `ai.embeddings` and optional `ai.reranking`, and the documentation settings file
`<docs.root>/docs.yaml`. The [`nevo-specflow docs`](../cli/nevo-specflow-docs.md) commands and
Runtime config loading validate the namespaces with the same rules. All three files are optional; a
missing file or key means the default.

| Settings                        | `.nevo/config.yaml` (project) | `.nevo/local/config.yaml` (local)               | `<docs.root>/docs.yaml` |
| ------------------------------- | ----------------------------- | ----------------------------------------------- | ----------------------- |
| `docs.root`                     | allowed                       | allowed; only the `docs` commands use it        | —                       |
| `docs.search.semantic`          | allowed (team default)        | allowed (workstation preference, inherited)     | —                       |
| taxonomy, path prefixes         | rejected                      | rejected (as part of `docs`)                    | allowed                 |
| `ai.embeddings`, `ai.reranking` | allowed (team default)        | allowed; the local value wins by key (safe URL) | —                       |

The `docs` command reads only these two namespaces and `docs.yaml`; other namespaces (including
`runtime` and other `ai` keys) are neither required nor validated by it.

### Documentation without an initialized project

The `docs` commands do not need an initialized project. A `.nevo/config.yaml` with only a `docs`
section is a complete configuration for them:

```yaml
# .nevo/config.yaml — documentation only
docs:
  search:
    semantic: true
```

Nothing adds the `.nevo/local/` entry to `.gitignore` in such a project, and the semantic index is
local cache below it. The CLI and the Runtime check with an uncached `git check-ignore` that Git
ignores `.nevo/local/cache/docs-index/` when they open the index (only with `ai.embeddings`
configured) and again immediately before every write batch of it (the writer lock, each slice of
a refresh, a refresh already running included, each progress record, the chunk cache, the start of
a background catch-up, a seed copy). The check fails closed: in a Git work tree only Git's answer
that it ignores the path admits a write. In a Git work tree that does not, nothing is written below
`.nevo/local/`: searches answer lexically with `index-unavailable` (``Git does not ignore
.nevo/local/cache/docs-index/, so the index is not written there; add `.nevo/local/` to the
project's .gitignore.``), and `semantic index` and `semantic status` exit 1 with the same reason.
When Git gives no answer (it fails, for example on a `safe.directory` refusal, does not answer
within 10 seconds, or cannot be run) and the project root or a directory above it has a `.git`
entry (or `GIT_DIR` is set, or the root cannot be resolved or a directory on the way cannot be
read), nothing is written either, with an `index-unavailable` reason that
names the failure but no path (`Git could not confirm that it ignores
.nevo/local/cache/docs-index/ (git check-ignore exited with code 128), …`). (An index that cannot
be read or written is reported as `index-unavailable` too, with the operating-system error in the
reason; that text can name an absolute path, and the Runtime's workspace search returns the reason
unchanged, so a client that shows it to other users reveals the checkout's location.) While a
check has refused, each search and status checks again, so writes resume once Git answers that the
path is ignored (the entry added, or Git working again). Add the entry:

```gitignore
.nevo/local/
```

A project outside any Git work tree (the CLI also serves plain directories) is written without
the entry, but only when that is established: Git gives no answer, no `.git` entry exists in the
project root or any directory above it, both along the root as given and along the root resolved
through symbolic links and junctions, and `GIT_DIR` is not set.

Such a project is not initialized: `nevo-specflow start` and `nevo-specflow project bootstrap`
refuse it and name `nevo-specflow init`, which adds the `runtime` and `git` sections and keeps the
existing ones (see [Enabling it in `nevo-specflow init`](#enabling-it-in-nevo-specflow-init)).

## `docs`

```yaml
# .nevo/config.yaml
docs:
  root: docs # documentation root, relative to the project root
  search:
    semantic: true # opt in to hybrid `search`; also needs `ai.embeddings`
```

| Key                    | Meaning                                                         | Default |
| ---------------------- | --------------------------------------------------------------- | ------- |
| `docs.root`            | Relative directory with `/` separators; no `.` or `..` segments | `docs`  |
| `docs.search.semantic` | `true` or `false`                                               | `false` |

An unknown key under `docs` or `docs.search` is an error; the taxonomy and path prefixes belong in
`<docs.root>/docs.yaml`.

## `<docs.root>/docs.yaml`

The documentation settings file describes the documentation itself and is committed next to it.

```yaml
# docs/docs.yaml
taxonomy:
  scopes: [shared, specflow] # allowed `scope` values
  areas: [cli, docs, testing] # allowed `areas` values
proposals: [ideas/] # path prefixes under `docs.root` whose documents are proposals
exclude: [templates/] # path prefixes under `docs.root` that are not part of the corpus at all
```

| Key               | Meaning                                                                   | Default      |
| ----------------- | ------------------------------------------------------------------------- | ------------ |
| `taxonomy.scopes` | Non-empty list of distinct values; any other `scope` is a `check` problem | unrestricted |
| `taxonomy.areas`  | Non-empty list of distinct values; any other area is a `check` problem    | unrestricted |
| `proposals`       | Directory prefixes relative to `docs.root` (a trailing `/` is optional)   | none         |
| `exclude`         | Directory prefixes relative to `docs.root`, validated the same way        | none         |

An absent or empty file means all defaults. An unknown key at the top level or under `taxonomy` is
an error naming the file. The file is not part of the corpus: only `*.md` files are scanned,
validated and indexed. It is read whenever a corpus is opened: by every `docs` command, and by a
running Runtime on every documentation request, which re-reads the `docs` settings and `docs.yaml`
of the requested checkout (a change takes effect on the next request, with no restart; the
exception is `ai.embeddings`, `minSimilarity` included, which the Runtime reads only at start). Document
types, required fields and statuses are the product frontmatter contract and are not configurable.

A document under a `proposals` prefix is a **proposal**: an idea or plan, not a current rule.
`context` never returns proposals; `search` skips them unless `--include-proposals` is given;
`list`, `find` and `get` return them.

Symbolic links (and Windows junctions) below `docs.root` are skipped by every command, whether
they point to a directory or a file, inside or outside `docs.root`: a link never loops the scan and
never adds files from elsewhere to the corpus. Put a document in the documentation tree itself
instead of linking it there.

Files under an excluded prefix are not scanned by any command: they need no frontmatter, are not
validated, indexed or searched. Use it for copy-me templates and similar non-documents. A relative
Markdown link into an excluded directory still resolves when the target exists (its `#fragment` is
not checked).

## `ai.embeddings`

The endpoint serves an embedding model, not a chat model: search returns document sections and the
agent composes answers from them. Any host with the OpenAI-compatible `POST /embeddings` call works
(Ollama, LM Studio, vLLM, llama.cpp server, Hugging Face TEI, OpenAI, Azure OpenAI), local or
remote.

```yaml
# .nevo/config.yaml — team default
ai:
  embeddings:
    baseUrl: http://127.0.0.1:11434/v1
    model: qwen3-embedding:0.6b
    queryInstruction: "Instruct: Given a question, retrieve documentation that answers it\nQuery: "
```

```yaml
# .nevo/local/config.yaml — this workstation's endpoint
ai:
  embeddings:
    baseUrl: https://embeddings.example.com/v1
    model: text-embedding-3-small
    apiKeyEnv: EMBEDDINGS_API_KEY
```

An endpoint in the committed project configuration is used as it is, with no local confirmation:
once `docs.search.semantic` is enabled and the endpoint is set (in either file), the first
`search`, `semantic index` or Runtime start sends document sections (their text with the document's
title, id, summary, scope, areas, tags and read_when) to it to embed them, and every search sends
the query. Configure in `.nevo/config.yaml` only an endpoint every contributor may send the
documentation to; a workstation that must not use it sets `docs.search.semantic: false` or its own
`baseUrl` and `model` in `.nevo/local/config.yaml`.

The Runtime embeds only through the `ai.embeddings` (and `ai.reranking`) of its own, trusted
Project Home configuration (loaded at Runtime start; changing the endpoint requires a Runtime
restart). It never reads `ai.embeddings` or `.nevo/local/config.yaml` from another checkout, so a
branch's configuration cannot redirect where document text is sent. Semantic search is enabled
when the effective `docs.search.semantic` is `true` and the Runtime has a trusted `ai.embeddings`.
Project Home's local value wins over the checkout's project value, so a project cannot keep
semantic search off with `false`. When neither is set, it is off. See
[ADR 0022 section 3](../../architecture/decisions/0022-workspace-scoped-documentation-reader.md).

In a linked worktree, the CLI keeps `docs.root`, `docs.yaml` and project-level
`docs.search.semantic` checkout-specific, while inheriting Project Home's effective AI
infrastructure (`ai.embeddings`, `ai.reranking`) and workstation `docs.search.semantic` by default
so the CLI and Runtime share the same embedding space. A conscious, untracked worktree-local
`.nevo/local/config.yaml` (not matching the Engine's unmodified Create copy) may override
`docs.search.semantic`, `ai.embeddings` and `ai.reranking` for the CLI; if that override points the
CLI at a different endpoint or model than the Runtime's, the two index identities differ and the
CLI and Runtime rebuild each other's shared index of that checkout (`index-building` until a
rebuild finishes).

The layers merge key by key, higher layers winning; the example resolves to the remote endpoint and
model with the project's `queryInstruction`. Whenever a higher layer changes `baseUrl` (under
normalized URL comparison), any inherited `apiKeyEnv` from lower layers is dropped so credentials
are never forwarded to a different endpoint unless the higher layer explicitly declares its own
`apiKeyEnv`. Either file alone may configure the endpoint. After merging, `baseUrl` and `model` are
required; a minimal endpoint is `ai.embeddings: { baseUrl, model }`.

| Key                | Meaning                                                                                   | Default             |
| ------------------ | ----------------------------------------------------------------------------------------- | ------------------- |
| `protocol`         | `openai-compatible` (`POST {baseUrl}/embeddings`), the only protocol                      | `openai-compatible` |
| `baseUrl`          | Absolute `http` or `https` URL without credentials, query or fragment                     | required            |
| `model`            | Model id sent to the endpoint                                                             | required            |
| `spaceId`          | Declared embedding space of the index (see Embedding space)                               | fingerprint         |
| `dimensions`       | Expected vector dimension; a different observed dimension is an endpoint error            | observed by probe   |
| `apiKeyEnv`        | Name of the environment variable holding the API key (upper-case letters, digits and `_`) | no key sent         |
| `queryInstruction` | Prefix added to queries only, for instruction-tuned models                                | none                |
| `minSimilarity`    | Relevance floor of the vector ranking, `0 <= minSimilarity < 1` (see Relevance cutoff)    | none (no floor)     |
| `batchSize`        | Texts per request when embedding documents                                                | 16                  |
| `timeoutMs`        | Per-request timeout for document embedding; query embedding uses at most 3000 ms of it    | 60000               |

`queryInstruction` is prepended to the query text as it is, so it must carry the model's whole
query format, including the separator before the question; for example the
`Instruct: <task>` line, a line break and `Query: ` for the Qwen3 embedding models. It applies to
queries only, so changing it needs no rebuild; it changes the similarity scale, so a
`minSimilarity` chosen for one instruction does not carry over to another.

### Relevance cutoff (`minSimilarity`)

Without it, hybrid search fuses the nearest sections by meaning of every query, so a query nothing
in the documentation answers (a typo of nothing, a random string) still fills the result with
documents found by meaning only (`wordMatch: false`). `minSimilarity` sets a floor on the **raw
cosine similarity** between the query embedding and a section's stored vector: sections below it
are not fused (a section exactly at it is). It applies before reciprocal rank fusion, never to fused
scores, and never to word matches: a section the BM25 ranking holds or a document the frontmatter
ranking holds stays in the result whatever its similarity. A search may then return fewer documents
than its limit, or none, still with `mode: hybrid`. The Runtime's `proposalsLeftOut` is counted
with the same floor. `minSimilarity` is a relevance filter for vector-only candidates, not a confidence measure of whether the documentation answers the question.

```yaml
# .nevo/local/config.yaml — a choice for this model and instruction only
ai:
  embeddings:
    baseUrl: http://127.0.0.1:11434/v1
    model: qwen3-embedding:0.6b
    queryInstruction: "Instruct: Given a web search query, retrieve relevant passages that answer the query\nQuery: "
    minSimilarity: 0.36
```

There is **no default**, deliberately: absent, every section with a positive similarity is fused,
as before. The key is not part of the index identity (changing it rebuilds nothing). Like the other
keys, the local value wins over the project's. The CLI reads it on every command; a running Runtime
uses the value it was started with, so restart the Runtime after changing it.

**Choosing a cutoff.** The similarity scale belongs to the model and the query instruction, not
to the product: with `qwen3-embedding:0.6b` on this repository, the best section of a real question
scores about 0.4–0.8, and the same model with another instruction shifts every score by about 0.1.
A floor is therefore a per-model, per-instruction choice, made by measurement on the corpus it
serves:

1. build the index, then run `pnpm docs:eval --random 150 --min-similarity none,0.30,0.32,…` (in
   this repository; [`tools/docs`](../../../tools/docs/README.md#retrieval-eval)) with and without
   the instruction (`--query-instruction`, `--no-query-instruction`);
2. compare, per floor, Recall@5, Recall@10 and MRR of the answerable questions (overall and for
   partial words and typos, which lose their match first: their similarity is the lowest of the
   answerable classes) with the false positives (questions without an answer that still get a
   document found by meaning only), using generated nonsense: hand-written nonsense is much easier
   to reject;
3. take the floor where false positives stop falling faster than recall; do not take one that
   removes random results but materially worsens correct questions.

Relative cutoffs (a margin below the best match, a z-score against all sections, the gap between
the first and the tenth match) were measured on this corpus and do not separate the cases: the
distributions of answerable and nonsense queries overlap completely. For this repository's
recommended local setting, see the
[local setup](../../engineering/repository/local-setup.md#semantic-documentation-search).

This is a first stage: an installation without a configured floor still gets results found by
meaning for a query nothing answers, until a safe default per model is defined (issue #156).

### Embedding space

The index records which embedding space its vectors belong to. By default that is a fingerprint of
the protocol, the normalized `baseUrl` (lower-case scheme and host, default port and trailing
slash dropped) and the `model`, so pointing the same model name at another server, or another model
at the same server, rebuilds the index on the next refresh, and searches answer lexically
(`index-building`) until it is rebuilt. Set `spaceId` (any non-empty string) when several servers
serve the same weights and should share one index, for example a team endpoint and a local copy
of the same model; it then replaces the fingerprint, and changing it rebuilds the index. The
fingerprint is deliberately conservative: it compares the configured text, not what the server
resolves it to, so `qwen3-embedding` and `qwen3-embedding:latest`, `localhost` and `127.0.0.1`, or
the same query parameters in another order are different spaces and cost one rebuild; declare a
`spaceId` to treat such spellings as one space.

A model whose weights change under the same name and server (an updated model tag, for example) is
caught by a probe: every full refresh (`semantic index`, the background catch-up a search starts
and the Runtime's refresh) embeds one fixed probe text and compares the vector with the one the
index recorded when it was built (every build records it, also one a search makes); a cosine
similarity below 0.999, or an index without a recorded probe, rebuilds the index. A search's own
bounded refresh does not compare the probe, so a weight change is noticed by the next full
refresh.

### Secrets

The API key is never stored in configuration. `apiKeyEnv` names the variable; the command reads it
when it calls the endpoint and sends it as a bearer token. The Runtime also finds it in
`.nevo/local/.env` ([keys of outside services](../../architecture/runtime/configuration.md#keys-of-outside-services)). These are rejected when the file is
loaded, with a message naming the file and key:

- a key that would hold a secret (`apiKey`, `key`, `token`, `accessToken`, `secret`, `password`,
  `authorization`, `bearer`);
- an `apiKeyEnv` value that is not an upper-case variable name (a pasted key is never one);
- credentials, a query string or a fragment in `baseUrl`.

Endpoints that need a query string are therefore not supported, including classic Azure OpenAI
deployments (an `api-version` query parameter and an `api-key` header); use an endpoint that accepts
`POST {baseUrl}/embeddings` with a bearer token.

A named variable that is not set is not a configuration error: `search` answers lexically with
reason `endpoint-unreachable` and `semantic status` reports it.

## Enabling it in `nevo-specflow init`

`init` of a new project asks, after the Git questions and before the review, **Enable semantic
documentation search?** (choices **No (default)** and **Yes**). Declining writes no `docs` or `ai` section; the review
shows `Semantic docs search: off`. On **Yes** it asks:

| Prompt                                                                                    | Default                     | Written as                        |
| ----------------------------------------------------------------------------------------- | --------------------------- | --------------------------------- |
| Embedding endpoint (OpenAI-compatible base URL)                                           | `http://127.0.0.1:11434/v1` | `ai.embeddings.baseUrl` (local)   |
| Embedding model                                                                           | `qwen3-embedding:0.6b`      | `ai.embeddings.model` (local)     |
| Environment variable holding the API key (the key itself is never stored; empty for none) | empty (no key sent)         | `ai.embeddings.apiKeyEnv` (local) |

The key itself is never asked for or written. The answers are validated with the same rules as
above before anything else happens; an invalid answer (for example a pasted key instead of a
variable name) is explained and the three questions are asked again, at most three times. Init then
writes:

```yaml
# .nevo/config.yaml
docs:
  search:
    semantic: true
```

```yaml
# .nevo/local/config.yaml
ai:
  embeddings:
    baseUrl: http://127.0.0.1:11434/v1
    model: qwen3-embedding:0.6b
    apiKeyEnv: EMBEDDINGS_API_KEY # only when a variable was named
```

Before the review it probes the endpoint once (one document embedding with the configured timeout)
and shows the latency and vector dimension, or why it failed (unreachable, timeout, HTTP status, or
the named variable not set). A failed probe does not fail `init`: the configuration is still written
and the review says `Semantic docs search: configured but unavailable, lexical for now (...)`;
`search` answers lexically until `docs semantic status` reports the endpoint available. On success
the review says `Semantic docs search: enabled (<model> at <baseUrl>, <n> dimensions)`. The probe
writes no index; the first `search` starts building it in the background (a `search` embeds at most
16 sections itself and leaves a larger gap to a background `docs semantic index`).

In a project whose `.nevo/config.yaml` has no `runtime` section yet (for example a
documentation-only configuration), `init` completes the existing files instead of refusing: it adds
its sections and keeps the existing ones and their comments. When the project configuration already
has a `docs` section or the local configuration an `ai` section, `init` does not ask the question
above and the review says `Documentation: the existing configuration is kept`. A section `init`
writes that already exists (`git` in either file) is refused before the first question, so no answer
is lost. A project
configuration with `runtime` is an initialized project; `init` refuses it.

Enabling semantic search in an already initialized project is not offered by any command: edit
the two files as shown.

## Optional verification of vector-only results

`ai.reranking` selects an external TEI-compatible `POST /rerank` endpoint. It is optional and has
no default model or threshold. Like embeddings, it may be set in project or local configuration;
local values override individual keys. The Runtime uses only its own trusted configuration for
all workspace searches, never a workspace checkout's AI endpoints or secrets.

```yaml
ai:
  reranking:
    baseUrl: http://127.0.0.1:11436
    minScore: 0.01
    minQueryLength: 4
    timeoutMs: 3000
    # apiKeyEnv: RERANKING_API_KEY
```

`baseUrl` and `minScore` are required together. The URL must be HTTP(S), without credentials,
query or fragment; `/rerank` is appended. `apiKeyEnv` names an upper-case environment variable,
never a literal secret. `minScore` is a finite number from 0 to 1 inclusive. `timeoutMs` is a
positive integer at most 3000 (default 3000), clipped to the remaining search answer budget.
The service owns its model and instruction; calibrate the threshold whenever either changes.
The example threshold is meaningful only for the evaluated Qwen3-Reranker-8B NF4 profile, together
with the embedding cosine floor 0.36. It is not a universal answerability threshold.

After ordinary ranking, only documents without a word match are verified, using their best
section's embedding text (metadata and body). Verification removes hits below `minScore`, preserves
ordering and word matches, and never fills the removed places with other candidates. Thus hybrid
search may return fewer results or none. The same verification applies when counting omitted
proposals; both rankings share one query embedding and one verification operation over distinct
candidate texts (HTTP batches of at most 32, sharing one deadline). No verification request is made when there are no vector-only candidates.

`minQueryLength` is an optional non-negative integer (default 0). It counts Unicode letters and
numbers after NFKC normalization, ignoring punctuation, spaces and emoji. Below it only word
matches are retained, in both proposal visibility rankings, without a verification request.
The evaluated English/Polish profile uses 4: short labels such as UI or Git still match by words;
short unknown terms require lexical evidence. Other language profiles may need a different bound.

The normalized response must contain exactly one finite score in [0, 1] for every input index.
When verification is needed, a missing API-key variable, endpoint failure, malformed response or timeout makes both rankings
lexical with reason `endpoint-unreachable`; unverified vector hits are never returned. There is
no reranker cache or index rebuild. A retained hit still does not guarantee that a document answers
the question, particularly when its words match.

## Effective search mode

`search` answers in `hybrid` mode only when `docs.search.semantic` is `true`, an endpoint is
configured and reachable, and the index is current; otherwise it answers `lexical` with a reason
(see the [CLI reference](../cli/nevo-specflow-docs.md#search)). Configuration problems fail every
`docs` command with exit 1; an unavailable endpoint or index never fails `search`, only the
explicit `semantic status` and `semantic index` (see the
[exit codes](../cli/nevo-specflow-docs.md#exit-codes)).

## Local cache

The semantic index lives in `.nevo/local/cache/docs-index/` below the project root: the vectors
(`vectors/`), the parsed chunks of each document (`units.json`), the progress records of the last
full refresh (`progress-*.json`) and the log and start marker of the background catch-up
(`catch-up.log`, `catch-up.started`). It is disposable cache
([project configuration and local state](../../architecture/runtime/configuration.md)): deleting it
costs only re-embedding. `search` writes nothing there while semantic search is not enabled. A
running Runtime shares the same index for the
[workspace documentation search](../api/workspace-docs.md) of that checkout, refreshes its own
checkout's index in the background on start and catches a larger gap up in process.

Each checkout has its own index; linked worktrees never share one. In a linked worktree without an
index, `search` and `semantic index` first copy the Project Home's index when the identity is the
same: the index identity (chunker version, protocol, model, embedding space, dimensions), the
recorded probe vector (reproduced by this checkout's endpoint) and the fingerprint of the effective
documentation settings (`docs.root`, `docs.yaml`, `docs.search.semantic`). Any difference copies
nothing and the index is built normally. The copy is written like any other write of the index
(writer lock, write admission), and the following refresh re-embeds only what differs (see
[seeding](../cli/nevo-specflow-docs.md#semantic-status-and-semantic-index)). Because the CLI in a
linked worktree inherits Project Home's effective AI configuration by default (ignoring unmodified
Create copies of `.nevo/local/config.yaml`), seeding matches automatically unless a conscious
worktree-local CLI override changes the endpoint or model. The Runtime seeds a workspace's missing
index from Project Home the same way, with these differences: it starts on the first documentation
request after a workspace corpus opens; it runs once per opened instance, so again after the
instance is evicted or the settings change; it runs only with semantic search on; and it embeds the
probe through the Runtime's trusted endpoint, not the worktree's local configuration.

The local configuration is gitignored, so when the Engine creates a linked worktree it copies
Project Home's `.nevo/local/config.yaml` into it when the worktree has none, and records the copy's
SHA-256. For documentation commands, an unmodified Create copy is ignored so updates to Project
Home's `ai.embeddings`, `ai.reranking` and local `docs.search.semantic` propagate to existing
worktrees automatically; a consciously edited (untracked) local configuration overrides the CLI,
and an unreadable local configuration or copy record fails explicitly. Close deletes
`.nevo/local/cache/` with the worktree, and deletes the local configuration only while it still
matches that recorded copy. A local configuration that was edited, that the Engine did not copy, or
that cannot be read stops Close until it is moved or deleted by hand, so a worktree's own settings
are never lost silently.
