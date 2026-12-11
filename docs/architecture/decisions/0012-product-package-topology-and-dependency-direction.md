---
id: adr.0012-product-package-topology-and-dependency-direction
type: adr
title: Product package topology and dependency direction
status: current
date: 2026-10-03
summary: >
  Nevo SpecFlow is one npm-distributed local product composed from source packages. Product
  capabilities, including Runtime and UI, live under packages; apps is reserved for a future
  independently deployed or independently operated host. Package dependencies flow toward shared
  contracts and neutral foundations, with @nevo/specflow as the product composition root; the Engine
  builds on the internal, pure workflow kernel @nevo/workflow.
related:
  - architecture.repository-structure
  - adr.0020-documentation-discovery-is-a-product-capability
  - adr.0021-product-neutral-ai-semantic-search-engine
  - adr.0023-neutral-workflow-coordinator-and-manual-execution
  - adr.0005-repository-tooling-is-separate-from-the-product-api
  - adr.0011-product-artifact-packaging-and-pnpm-compatibility
  - design-system.principles.system-boundary
---

# 0012 — Product package topology and dependency direction

## Status

Current. Amended: Runtime depends on the Engine (`@nevo/specflow-runtime -> @nevo/specflow-engine`),
because its HTTP features and managed Sessions call Engine operations instead of owning mutation
logic (`architecture.runtime.specflow-engine`). The diagram and rules below include that edge.

Amended 2026-11-14 ([ADR 0023](0023-neutral-workflow-coordinator-and-manual-execution.md)): the
Engine depends on the internal, product-neutral workflow kernel `@nevo/workflow`
(`@nevo/specflow-engine -> @nevo/workflow`); its rules are under "Dependency direction".

Amended 2026-12-09 (Task context section references): the Engine depends on the pure Markdown
section outline of the neutral semantic search package
(`@nevo/specflow-engine -> @nevo/ai-semantic-search/markdown-sections`), so a section reference
(`<document>#<section>` in a Task's context and in `specs documents read`) means exactly the section
`docs get <id>#<section>` and the semantic index mean, from one algorithm instead of a copy. The rule
is under "Dependency direction".

## Context

Nevo SpecFlow is installed and updated as one npm-distributed product. The public
`nevo-specflow` executable owns setup and lifecycle commands. `nevo-specflow start` is the
product-level startup entry point: it composes the Runtime and built local UI on one HTTP origin,
and it remains the place where workflow/provider capabilities and other product-owned services are
added as those capabilities land.

The repository also has an `apps/*` workspace glob. Treating every executable server or browser UI
as an `apps/*` entry would create deployment boundaries that the product does not actually have.
Runtime and UI are not independently versioned or shipped products; they are source capabilities
composed into the same installable SpecFlow artifact.

At the same time, source-package boundaries remain valuable. They keep contracts, neutral
infrastructure, Runtime policy, UI code, and the public product shell independently testable and
prevent transport or presentation concerns from becoming one large package.

## Decision

### One distributed product, multiple source packages

- `@nevo/specflow` is the **product composition root and npm-distributed application package**. It
  owns the public executable, product-level command composition, packaging, and startup composition.
- `@nevo/specflow-runtime` remains a product capability package. Owning a long-lived Fastify server
  does not by itself make it an `apps/*` entry.
- The SpecFlow UI lives at `packages/specflow-ui` as `@nevo/specflow-ui`. It owns the React
  application source and frontend build output, but is still part of the same local SpecFlow
  product. The final product artifact may embed its built assets and Runtime may serve them as part
  of `nevo-specflow start`.
- `apps/*` is optional. It is reserved for a future host that has a genuinely independent
  deployment or operational lifecycle, such as a separately deployed hosted service or website.
  A package does not move to `apps/*` merely because it has a process, HTTP server, router, or UI.

### Dependency direction

Arrows point from a consumer to a dependency:

```text
@nevo/specflow
  |-> @nevo/specflow-engine --> @nevo/specflow-contracts/documents (neutral vocabulary and schemas only)
  |                         \-> @nevo/workflow (neutral workflow kernel, Node only)
  |                         \-> @nevo/ai-semantic-search/markdown-sections (pure section outline only)
  |-> @nevo/specflow-runtime -> @nevo/specflow-engine (application API, never ./testing)
  |                            \-> @nevo/specflow-contracts -> @nevo/authorization
  |                            \-> neutral foundations as needed
  |
  |-> @nevo/specflow-docs ----> @nevo/ai-semantic-search (neutral)
  |      (also consumed by Runtime)  \-> @nevo/specflow-contracts
  |
  \-> @nevo/specflow-ui -----> @nevo/specflow-contracts
                               \-> @nevo/http-client
```

The diagram shows allowed direction, not a requirement that every package directly depends on every
package reachable below it.

- Product-neutral packages such as `@nevo/authorization`, `@nevo/http-client` and
  `@nevo/ai-semantic-search` MUST NOT depend on SpecFlow product packages. They MAY depend on
  other neutral Nevo packages if a real shared dependency is introduced later.
- `@nevo/specflow-contracts` MAY depend on neutral primitives but MUST NOT depend on Runtime, UI,
  `@nevo/specflow-docs`, any other SpecFlow capability package, or the product composition root.
- `@nevo/specflow-engine` MAY import the neutral documents vocabulary and schemas from
  `@nevo/specflow-contracts/documents` (archetype and template definitions, document ids, limits and
  error codes) and nothing else from that package. It MUST NOT import Runtime, UI, the product
  composition root or the authorization policy, and no other contracts entry point. It MAY import
  `@nevo/ai-semantic-search/markdown-sections` (the pure Markdown section outline: section ids and
  line ranges) and nothing else from that package: no embedding, index, ranking or search module
  (amended 2026-12-09).
- `@nevo/workflow` is an internal, product-neutral, Node-only source package (private, bundled into
  `@nevo/specflow`, never published on its own). It is a pure decision library over values: it MUST
  NOT import any workspace package, the file system, the network, a process API or a UI, HTTP or CLI
  framework. Its imports are an allowlist: its own relative modules, `node:crypto` and `node:util`
  (and `vitest` in tests), enforced by `workflowBoundaries` (`tools/eslint/boundaries.mjs`). Ambient
  time, randomness and process globals (`Date`, `Math.random`, timers, `process`, `Buffer`, ...) are
  refused by lint; the host supplies them. Its modules stay acyclic, and so do the folders of the
  Engine's `workflow/` capability (`tools/eslint/check-import-cycles.mjs`). Only the Engine depends
  on it; Runtime, CLI and UI reach workflow behaviour through the Engine.
- Runtime MAY consume the Engine's application API, shared contracts and neutral foundations. It
  MUST NOT import `@nevo/specflow-engine/testing` in production code, and MUST NOT depend on UI or
  `@nevo/specflow`.
- `@nevo/specflow-docs` MAY depend on `@nevo/ai-semantic-search`, `@nevo/specflow-contracts` and
  neutral foundations. It MUST NOT depend on Runtime, Engine, UI or the product composition root.
  Runtime MAY consume it (amended 2026-11-09 by
  [ADR 0020](0020-documentation-discovery-is-a-product-capability.md)).
- UI MAY consume shared SpecFlow contracts and neutral client infrastructure. It MUST NOT import
  Runtime internals, the product composition root, or the authorization policy implementation.
  Server-owned authorization decisions reach UI through product contracts/capabilities instead.
- `@nevo/specflow` MAY compose product capabilities. Reverse imports from capabilities into the
  composition root are forbidden.
- Cross-package behavior is consumed through declared package exports and workspace dependencies,
  not by reaching into another package's source tree.

The repository ESLint configuration enforces the high-value import directions above. Package
manifests remain the source of truth for actual workspace dependencies and Turborepo execution
order.

## Consequences

- UI migration has an explicit destination and does not need to invent an application/deployment
  boundary.
- Runtime can remain cohesive while still being independently testable from the public CLI shell.
- Shared contracts stay usable by both Runtime and UI without either side depending on the other.
- The final npm artifact can evolve its internal composition without exposing repository package
  topology as an installation concern.
- If SpecFlow later gains a separately deployed service or website, that host can be introduced
  under `apps/*` without moving reusable product capabilities out of `packages/*`.

## Revisit trigger

Revisit this decision if a SpecFlow surface gains an independently deployed, independently
versioned, or independently operated lifecycle that is no longer an implementation detail of the
single local npm-distributed product.
