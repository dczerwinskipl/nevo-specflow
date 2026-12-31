---
id: architecture.runtime.configuration
type: architecture
title: Project configuration and local state
status: current
read_when:
  - adding or moving SpecFlow configuration
  - deciding whether a setting is committed or workstation-local
  - adding Runtime-owned local persistence
  - adding a local cache or index
summary: >
  Nevo SpecFlow uses one .nevo namespace: committed project configuration and definitions,
  ignored workstation-local configuration, persistent application-owned local state and a
  disposable local cache.
related:
  - adr.0017-definitions-as-project-data
  - adr.0020-documentation-discovery-is-a-product-capability
  - adr.0021-product-neutral-ai-semantic-search-engine
  - docs.architecture-runtime-readme
  - architecture.runtime.ownership-and-lifecycle
  - reference.cli.nevo-specflow-contract
  - architecture.runtime.endpoint-policy
---

# Project configuration and local state

Nevo SpecFlow uses one repository namespace:

```text
.nevo/
├── config.yaml                 # committed product configuration container
├── agent-instructions.md       # committed
├── agents/                     # committed definitions/instructions
├── definitions/                # committed definitions (ADR 0017): document types, archetypes,
│                               #   workflows, agent archetypes, task types (ADR 0019)
└── local/                      # entirely Git-ignored
    ├── config.yaml             # workstation/operator configuration + secrets
    ├── .env                    # optional: keys of outside services, one NAME=value per line
    ├── state/                  # persistent application-owned local data; must not be deleted
    ├── cache/                  # disposable, rebuildable data; safe to delete
    ├── scratch/                # files agents write while they work; kept until the worktree is closed
    └── closed/                 # copies of files from closed worktrees; the person deletes them
```

The canonical ignore entry is:

```gitignore
.nevo/local/
```

Do not introduce a sibling `.nevo-local/` namespace.

`.nevo/local/` has exactly these six top-level entries. A capability that needs local data adds a
subdirectory inside `state/` or `cache/` (for example `cache/docs-index/`). It MUST NOT add another
top-level entry under `.nevo/local/`, another ignore entry, or a setup step for its directory: the
single ignore entry already covers it, and the capability creates its subdirectory on first use.
`nevo-specflow init` writes that entry. A capability that can write below `.nevo/local/` in a
project `init` has not set up (the documentation search cache, see
[documentation and embeddings](../../reference/configuration/documentation-and-embeddings.md#documentation-without-an-initialized-project))
first checks that Git ignores the directory and writes nothing there otherwise.

## Ownership

The product owns the **configuration containers and composition**, not the meaning of capability
settings. It owns Git-root discovery, the `.nevo/` namespace, file locations, ignore rules,
serialization, and the top-level namespaces contributed by capabilities. Git ownership: everything
shareable about Git (`git.enabled`, `git.worktrees.*`, `git.integrationTargetBranch`,
`git.integration`, `git.commits.protectedBranches`/`allowedBranches`) lives in the committed project config; the local
config holds only machine-local values such as `git.worktreesRoot`, plus `git.commits.auto.<capability>`: the
second explicit exception (ADR 0018), allowed because turning auto-commit off never loosens a safety control.
The third is `git.hosting` (ADR 0046): it only says where pull requests are read from.

Current shape:

```yaml
runtime:
  server: ... # address, TLS and the optional rateLimit; local may override
  authentication: ...
  authorization: ...

specs:
  overview:
    current:
      sections:
        - requires-attention
        - in-progress
        - not-started
        - ended

sessions:
  enabled: false # managed Sessions feature; default false
  providers: # product default false; project recommends enabled, local may override
    mock: { enabled: false } # test/demo only
    claude: { enabled: false }
    codex: { enabled: false }
    antigravity: { enabled: false }
  maxConcurrentAgents: 3 # agents writing at once in different checkouts; 1 to 16, default 3
  agentInstructions: .nevo/agent-instructions.md # optional; default: AGENTS.md when present
  web:
    enabled: true # agents may search the web, read public pages and get photographs; default true; off here or locally is off
  browser: # local only; default: an installed Chrome, Edge or Chromium
    executable: C:\Program Files\Google\Chrome\Application\chrome.exe
  photos:
    apiKeyEnv: PIXABAY_API_KEY # the name of the key, never the key; this is the default

git:
  enabled: true
  worktrees: ...
  integrationTargetBranch: ...
  commits: ...

docs:
  root: docs # the taxonomy and path prefixes are in <docs.root>/docs.yaml
  search:
    semantic: true

ai:
  embeddings: ...
```

Runtime infrastructure owns composition and file loading, while feature modules own the meaning of
their configuration. Auth owns `runtime.authentication` and `runtime.authorization`; server
composition owns `runtime.server`; Specs owns the top-level `specs` namespace; Runtime Sessions
owns the top-level `sessions` namespace (`features/sessions/configuration.ts`); the Engine's
version-control capability owns `git`, whose keys and defaults are in
[SpecFlow Git/worktree configuration](../../reference/configuration/specflow-git-worktrees.md). The documentation
capability (`@nevo/specflow-docs`,
[ADR 0020](../decisions/0020-documentation-discovery-is-a-product-capability.md)) owns the `docs`
namespace and, while it is the only consumer, `ai.embeddings` and optional `ai.reranking`. Runtime config loading invokes that
package's parsers for these namespaces like any other feature parser. The `nevo-specflow docs`
command uses the same parsers but is not Runtime config loading: it works without either config
file (using the defaults in ADR 0020), reads and validates only `docs`, `ai.embeddings` and `ai.reranking`, and does
not require the `runtime` section.

**Documentation-only configuration.** A `.nevo/config.yaml` with only a `docs` section (and
optionally `ai.embeddings` and `ai.reranking`) is a valid configuration for the `docs` commands; using documentation
does not require initializing the project. It is not an initialized project: the `runtime` section
is the initialization marker. Runtime config loading and `nevo-specflow project bootstrap` refuse a
project configuration without `runtime` and name `nevo-specflow init`, which completes the file (see
Initialization).

**Documentation settings file.** What describes the documentation itself — the `scope`/`areas`
taxonomy, the proposal and excluded path prefixes — is not in `.nevo/config.yaml` but in the
optional `<docs.root>/docs.yaml`, committed next to the documents. The documentation capability owns
and validates it whenever it opens the corpus (the `docs` commands, and the Runtime when it first
uses the corpus); it is not part of the corpus. The keys are in the
[configuration reference](../../reference/configuration/documentation-and-embeddings.md).

Configuration dependencies flow in one direction:

```text
config/parsing primitives
        ↓
feature-owned configuration
        ↓
Runtime config composition/loading
```

`config/parsing/` contains only low-level configuration parsing support such as
`RuntimeConfigError` and reusable value parsers. Feature configuration depends on those primitives,
not on Runtime config loading or composition. Feature configuration parsers are exposed through each
Runtime feature boundary and invoked by the configuration composition layer. Infrastructure must not
reproduce feature-specific validation.

Runtime initialization (`initRuntime`) owns Auth/server setup prompts, defaults, project/local
split, password hashing, secret policy, merge rules, and effective-config validation. Specs Overview
section configuration is optional project policy and defaults to the standard Current section order.

The product initializer calls `initRuntime`, wraps its contribution under `runtime`, and writes
the aggregate documents without reconstructing Runtime settings.

Server settings (`host`, `port`, `publicOrigin`, `tls.enabled` and the shared endpoint `rateLimit`
budget described in [Runtime endpoint policy](endpoint-policy.md)) are set by the project and may be
overridden locally; TLS certificate and key paths are local only. The merged Runtime config is
validated after composition, and local config cannot change project-owned authentication policy.

`GET /api/settings` shows this configuration with the source of each value
([Settings HTTP API](../../reference/api/settings.md)). Its page readers
(`features/settings/pages/`) list the keys that are safe to show; a new configuration key appears as
`<hidden>` until its page lists it.

This namespace boundary is deliberate. Future AI, workflow, repository, or integration
configuration can add their own top-level capability namespace without becoming an unknown Runtime
key. Runtime config loading extracts only `runtime` before applying Runtime validation.

## Project versus local

Effective configuration is composed from three layers:

1. **Product defaults** — built-in defaults provided by SpecFlow.
2. **Project configuration (`.nevo/config.yaml`)** — source-controlled team defaults and project policy.
3. **Local configuration (`.nevo/local/config.yaml`)** — git-ignored workstation overrides, local paths, and secrets.

By default, **local configuration overrides project configuration** per key (while security-sensitive maps such as `password.accounts` replace rather than merge). Exceptions are limited to real project policy and safety guardrails:

- **Project-only policy (local override rejected):**
  - `runtime.authentication` policy: `mode`, `users`, `providers.password.enabled`, and `providers.oidc.instances` (except `clientSecret`).
  - `runtime.authorization.assignments`.
  - `git.integration`, `git.commits.protectedBranches` and `git.commits.allowedBranches`.
- **Local-only (rejected in committed `.nevo/config.yaml`):**
  - `runtime.server.tls.certFile` and `keyFile`.
  - `runtime.authentication.localUserId`, `providers.password.accounts`, and `providers.oidc.instances.<id>.clientSecret`.
  - `sessions.providers.<id>.executable` and `sessions.providers.<id>.compatibility` (`additionalBuiltinPlugins` for `claude`, `ignoreUnknownFrames` for native providers; both the former and `ignoreUnknownFrames` for `codex` are accepted without effect).
  - `sessions.providers.codex.logErrorOutput` (default `false`): when a Codex Turn stops without a result, the Runtime log also holds the end of what Codex wrote to its error output, see [Codex provider](../../reference/providers/codex-provider.md#settlement).
  - `sessions.browser.executable`: the absolute path of the browser that [draws pages for agents](page-pictures.md#which-browser).
  - `git.worktreesRoot`.
  - `git.hosting.tokenEnv`: names of environment variables, never a token ([Git host configuration](../../reference/configuration/git-hosting.md)).
  - Secrets in `ai.embeddings` / `ai.reranking` (only `apiKeyEnv` naming an environment variable is permitted).
- **Overridable locally (`Local > Project > Product default`):**
  - `runtime.server`: `host`, `port`, `publicOrigin`, `tls.enabled`, `rateLimit`. When `authentication.mode` is `none` and `host` or `publicOrigin` is non-loopback, Runtime logs a startup warning.
  - `specs.overview.current.sections`.
  - `sessions`: `enabled`, `maxConcurrentAgents`, `agentInstructions`, `photos.apiKeyEnv` (see [keys of outside services](#keys-of-outside-services)), and `providers.<id>.enabled` (legacy project `allowed` is accepted during migration).
  - `sessions.web.enabled` only restricts: `false` in either file switches the web off, and a local `true` does not bring back what the project switched off.
  - `sessions.providers.<id>.defaultModeId` overrides the product's verified default native provider mode for new workflow Sessions; a local value overrides the project choice. The mode id must be one offered by that provider. Existing Sessions keep their saved mode until a user changes it. Writing modes require `session.execute-write`; the UI identifies Full access/Bypass permissions modes and explains their broader local access before selection.
  - `git`: `enabled`, `integrationTargetBranch`, `worktrees.branchPattern`, `worktrees.baseRef`, `commits.auto.<capability>`, `hosting.provider` and `hosting.host`.
  - `docs` (`root`, `search.semantic`) and `ai.embeddings` / `ai.reranking`.

### Keys of outside services

Configuration names a key, in upper-case letters, digits and `_`, and never holds it: `sessions.photos.apiKeyEnv` (default `PIXABAY_API_KEY`),
`apiKeyEnv` of `ai.embeddings` and `ai.reranking`, and `git.hosting.tokenEnv` for the [Git host](../../reference/configuration/git-hosting.md). The Runtime looks for that name in its own environment
and then in `.nevo/local/.env`:

```dotenv
# .nevo/local/.env (ignored by Git)
PIXABAY_API_KEY=...
```

- One `NAME=value` per line. Empty lines and lines that begin with `#` are skipped, and quotes around a value
  are removed. Nothing is expanded.
- A variable of the environment wins over the file.
- The file is read when a key is needed, so a change counts without a restart.
- Only the Runtime reads it. A command such as `nevo-specflow docs search` takes its key from the environment.
- No value of the file becomes part of the environment of the Runtime, of a provider or of a command, and none
  is logged or shown. An agent that may read files or use a terminal can still open the file, as anything else
  in the checkout.

#### Photographs for agents

Agents find photographs with `fetch_image`, wherever they may use the web (`sessions.web.enabled`). Without a key they come from Wikimedia Commons, which has fewer
photographs that suit a product, takes only about 10 requests in a minute from SpecFlow and is at times too busy. For photographs from Pixabay:

1. Create a free account at <https://pixabay.com>. Signed in, open <https://pixabay.com/api/docs/>: the key is on that page, under
   "Parameters".
2. Write the line `PIXABAY_API_KEY=<your key>` in `.nevo/local/.env` of the project.
3. Ask an agent for a photograph. The answer of the tool says that it is from Pixabay. A key that Pixabay does
   not accept is named in the answer too.

### Session providers: project and workstation

```yaml
# .nevo/config.yaml (committed): optional project overrides of product defaults
sessions:
  enabled: true
  providers:
    claude: { enabled: true, defaultModeId: bypassPermissions }
    codex: { enabled: true, defaultModeId: unrestricted }
```

Without an override, Claude uses Auto when the selected model supports it (otherwise Accept Edits),
Antigravity uses Accept Edits, and Codex uses its default workspace mode. Full access and Bypass
permissions are opt-in: select them in the mode picker for a Session, or explicitly set a provider's
`defaultModeId` in project configuration. The picker explains their broader local access before
selection. Writing modes remain subject to project-wide `session.execute-write` authorization and
Engine admission; choosing a mode does not bypass either check.

```yaml
# .nevo/local/config.yaml (ignored): workstation overrides
sessions:
  providers:
    claude: { executable: /abs/path/claude, defaultModeId: auto } # path and mode can be workstation-specific
    codex: { enabled: false } # turned off on this machine
    antigravity: { enabled: true } # enabled locally even if project omitted it
```

Without `executable` the Runtime finds the CLI itself: on PATH, then in the vendor's install
locations, running only a candidate whose version command answers. A configured `executable` is the
only candidate and is never replaced by another copy: when it is missing or fails, the provider is
unavailable and says so. Changing it takes effect after a Runtime restart. The order, locations and
trust rules are in [executable discovery](../../reference/providers/executable-discovery.md).

Product default for every provider is `enabled: false`. When `sessions.enabled` is `true`, each
provider whose effective `enabled` is `true` is probed; any native provider with effective
`enabled: false` is listed in the catalogue as unavailable with `NOT_ENABLED_ON_WORKSTATION`
([Sessions API](../../reference/api/sessions.md)). The `mock` provider is test/demo only and is
listed when enabled or when enabled in project config and disabled locally.

`.nevo/local/state/` is reserved for persistent application-owned data that cannot be rebuilt, such as
Session bindings, transcript and read-model records, workflow operation records, human-verification records, provider
aliases, and bounded diagnostics. Users should not treat that state as editable configuration, and
it MUST NOT be deleted to recover from a problem.

`.nevo/local/cache/` holds data that can always be rebuilt from project files and configuration,
such as the semantic documentation index (`cache/docs-index/`). Cache contents are never migrated:
a capability that finds an incompatible cache discards and rebuilds it. Deleting `cache/` or any
subdirectory is always safe and costs only the rebuild. Data that cannot be rebuilt belongs in
`state/`, not `cache/`.

`.nevo/local/scratch/` holds the output files of agents in the checkout they work in
([agent step execution](agent-step-execution.md)).

`.nevo/local/closed/<key>/` of the Project Home holds what a Close copied from the worktree it removed:
the scratch files without build output, and below `files/` the files a person decided to keep
([files of the worktree](specification-close-admission.md#files-of-the-worktree)). SpecFlow does not
read or delete them.

## Definitions are not flattened into config.yaml

Large declarative definitions keep their own committed files. Agent definitions already live under
`.nevo/agents/`; deterministic workflows, agent archetypes and task types are definition kinds
under `.nevo/definitions/{workflow,agent-archetype,task-type}/`
([ADR 0019](../decisions/0019-workflow-kernel-and-automatic-continuation.md)). Aggregate config may
select/default such definitions, but should not absorb their full bodies.

## Initialization

`nevo-specflow init` owns repository bootstrap only:

- discover the Git repository root;
- create `.nevo/config.yaml` and `.nevo/local/config.yaml`, or complete existing ones that have no
  `runtime` section (for example a documentation-only configuration): it adds its sections, keeps
  the existing sections and comments, and refuses a section it writes that already exists before
  the first question. A configuration
  with `runtime` is an initialized project and init refuses it;
- ensure `.nevo/local/` is ignored and verify the concrete local config path with Git;
- compose and serialize capability-owned contributions;
- write local config first and committed config last as the success marker, rolling back on failure
  (a completed file gets its previous content back).

The product shell resolves the Git repository root for both `init` and `start`, then passes
absolute config paths and the project root into Runtime. Runtime does not discover product file
locations from `process.cwd()`.

Runtime setup first decides whether authentication is required. Required authentication can combine
username/password with one or more named OIDC instances; at least one login method must remain
enabled. Password setup hashes secrets inside Runtime, while every OIDC client secret stays local.

For a new password user, the username is also the canonical user id; the wizard does not ask for a
second technical identifier. Additional password accounts explicitly choose `New user` or
`Existing user`. OIDC identities are configured by allowed email; the normalized email becomes
their stable configured identity automatically, while human-facing profile data comes from verified
OIDC claims at sign-in rather than from init prompts.

A role is selected immediately whenever setup creates a new user. The first-created user defaults to
`admin`; subsequent users default to `developer`. Setup preserves creation order explicitly and
cannot finish without at least one administrator. Trusted local mode keeps its local identity without
showing a login screen.

Before the product shell asks to write files, Runtime contributes a human-readable review of its
non-secret choices: authentication mode and methods, named OIDC instances and ids, issuer/client id,
identity-to-user mappings, canonical users, and role assignments. Passwords, hashes, client secrets,
and other workstation-local secrets are never included in that review.
