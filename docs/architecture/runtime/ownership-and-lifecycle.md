---
id: architecture.runtime.ownership-and-lifecycle
type: architecture
title: Runtime ownership and lifecycle
status: current
read_when:
  - adding a long-lived Runtime capability or resource
  - introducing HTTP, realtime, MCP, provider-process, or persistence infrastructure
  - changing startup, shutdown, cancellation, or restart recovery
  - adding a GET route, work that several requests share, or looking into a slow request
  - deciding whether a concern belongs to Runtime or a transport adapter
summary: >
  Nevo SpecFlow Runtime is the composition and lifecycle owner for long-lived local
  application resources. Transports are adapters, resources have one lifecycle owner,
  startup/shutdown are deterministic, and restart recovery reconciles durable state
  before accepting conflicting work.
related:
  - architecture.principles.enforceable-invariants
  - architecture.ai.canonical-session-turn-work
  - architecture.ai.provider-boundary
  - engineering.shared.async-and-lifecycle
  - engineering.shared.effects-and-io
  - architecture.principles.normative-language
---

# Runtime ownership and lifecycle

The **Nevo SpecFlow Runtime** is the long-lived local backend of the product. It is not
synonymous with an HTTP server.

Engine-owned offline Specification Create/Close journals and canonical workspace bindings
are distinct from Runtime's long-lived provider resources; see
[Engine boundaries](specflow-engine.md).

A Runtime instance composes application capabilities and owns the lifetime of resources
that survive longer than one CLI operation.

## Runtime component layers

This groups **responsibilities inside one long-lived Runtime host**, rather than imposing
technical folders or an N-layer call chain. Feature modules are peers composed by the
Runtime root; CLI, HTTP and SSE are adapters rather than independent mutation engines.

```mermaid
block-beta
  columns 1
  block:hostBoundaries
    columns 2
    hostTitle["1. Runtime host boundaries"]:2
    hostHttp["HTTP API, SSE and UI assets"]
    hostCli["Start and auth CLI adapters"]
  end
  block:composition
    columns 2
    compositionTitle["2. Composition and lifecycle"]:2
    compositionRoot["Startup, shutdown and configuration"]
    compositionPolicy["Product authorization policy"]
  end
  block:features
    columns 3
    featuresTitle["3. Runtime features"]:3
    featureSpecs["Specs, Documents, Tasks, Workflow"]
    featureSessions["Sessions, providers and interactions"]
    featureDocs["Documentation reader and search"]
  end
  block:resources
    columns 2
    resourcesTitle["4. Owned resources and ports"]:2
    resourceEngine["SpecFlow Engine API"]
    resourceDb["Session SQLite worker"]
    resourceProvider["Managed provider processes"]
    resourceDocs["Documentation search"]
  end
```

The diagram shows **ownership**, not an assertion that every feature calls each port or
that SQLite belongs to Engine. Runtime calls Engine in-process for Specifications, Tasks, documents,
workflow and workspace claims. Session storage and provider process lifetimes stay Runtime-owned.
Source boundaries: `packages/specflow-runtime/src/runtime.ts`,
`src/server/` and `src/features/*/index.ts`.
See [Engine boundaries](specflow-engine.md),
[Managed Session lifecycle](../ai/session-storage-and-lifecycle.md) and
[UI application architecture](../../product/specflow/ui/application-architecture.md).

## Responsibility boundary

Runtime may own resources such as:

- provider processes and provider/session registries;
- local persistence and execution records;
- filesystem/worktree watchers;
- HTTP or realtime servers;
- local MCP endpoints;
- background coordinators, timers, and queues;
- cancellation and shutdown coordination.

HTTP, realtime transports, MCP, CLI, and UI are **external boundaries/adapters**. They expose
or consume application operations; they do not become the source of truth for lifecycle or
workflow state.

## Composition root

There is one Runtime composition path for production behavior.

Entrypoints MAY differ — CLI start, development bootstrap, tests — but production
construction MUST NOT create subtly different dependency graphs or lifecycle semantics.

The composition root:

1. creates infrastructure dependencies;
2. constructs application capabilities/coordinators;
3. starts externally reachable adapters only when their dependencies are ready;
4. owns shutdown in reverse dependency order.

### Runtime feature modules

Product capabilities are composed as Runtime feature modules under
`packages/specflow-runtime/src/features/<feature-name>/`. Infrastructure such as server startup,
configuration loading, CLI adapters, and Runtime lifecycle remains outside that tree.

Each feature exposes its Runtime-facing surface from its own `index.ts`. Code outside a feature
uses that boundary instead of importing internal sub-slices. A feature may split recursively when
behavior is materially different; for example Specs Overview owns independent
`overview/current/` and `overview/archive/` read use cases while sharing an Overview-owned
repository port and visibility policy.

Feature modules may contribute:

- authorization resources/capabilities owned by that feature;
- route/application registration;
- replaceable dependencies exposed intentionally for composition or tests.

Product role policy is not feature-owned. The Runtime composition root maps the collected
capabilities into the configured product roles and passes that policy to Auth.

Cross-cutting Auth does not import Specs, Sessions, Settings, or another product feature to discover
their capabilities. The composition root creates the product features, collects their capability
catalogue, defines the product role policy, then supplies both to Auth. Capability-discovery
validation is built from the same injected resource catalogue.

Dependency direction is therefore:

```text
feature contracts / capability declarations
              ↓
        product features
              ↓
      Runtime composition
        ↙             ↘
      Auth       feature registration
```

A product feature may consume Auth's public request-authorization boundary. Auth MUST NOT depend
back on the feature implementation merely to learn which product capabilities exist.

Feature-local ports and adapters stay with the capability that owns them. Do not create root
technical buckets such as a generic `repositories/` folder when the port exists only for one
sub-capability.

### Canonical Specification discovery and read policy

Engine's verified Project Home registry selects the authoritative checkout. The manifest in that
checkout supplies canonical Specification metadata. Runtime only projects Engine reads and MUST
NOT fall back to demo data or an unbound primary duplicate if a bound workspace is unavailable.
The Overview marks that Specification as unreadable and answers for the others
([Canonical discovery](project-home-and-workspaces.md#canonical-discovery)).
For an authorized, scoped Overview, discovery skips manifest reads from explicitly bound linked
worktrees outside the authorized Spec set. Primary still must be validated as a whole because
unbound canonical Specs are discovered there and cannot be enumerated by registry bindings alone.
Thus primary manifest corruption is a project-level integrity failure (HTTP 503), even for
scoped reads. These are deliberately asymmetric behaviors, not permission to silently skip
corrupt manifests.

A read without a coordinated writer lock is not a transaction across files. It must use bytes
and metadata from the same opened file, verify the authority registry revision before returning
the projection, and fail explicitly if canonical selection changes during the read. On-demand
HTTP re-read observes later CLI updates; there is no promise of an atomic multi-Spec filesystem
snapshot or freshness beyond the final validation instant.

Task/Workflow projections remain separate from unvalidated manifest `tasks` entries. The Task set
and each Task's state are the Engine's execution records (`tasks/index.yaml` lists the
Tasks, `.execution/` holds the runs), read through the
[workflow kernel](../workflow/workflow-kernel.md); Runtime must not synthesize progress, completion
or execution state from unknown Task payloads.

## One lifecycle owner

Every process, server, timer, listener, stream, connection, registry entry, or other
long-lived resource has one explicit owner responsible for:

- creation;
- active lifetime;
- cancellation;
- terminal transition;
- cleanup after success, failure, partial startup, or shutdown.

Two subsystems MUST NOT independently own the same resource.

## A read ends with its client, an operation does not

A GET has one owner: the client that waits for it. When its connection (with HTTP/2, its stream)
closes before the answer is complete, the request starts no other Git process and stops waiting for
the project control lock. A Git process that runs gets a second to end by itself and is ended after
that. A lock the request already holds is released the usual way. A request of any other method is an operation: it runs to its end whether or not its
client waits. The exception is a route that only reads and is a POST because its request does not fit a
URL, such as the patches of a batch of files: its route says `config: { clientRead: true }`, and
everything said here of a GET holds for it.

`server/client-reads.ts` opens the scope for every such read, and the Engine's Git readers follow it
(`git/client-read.ts`), so a route does nothing for it. Three rules follow:

- A GET MUST NOT change a repository or a record. Nothing would finish such a change.
- Work whose result others get too runs in `runSharedWork`: a request several clients wait for, a
  value kept in memory, a background job or a timer. It does not end with the client that started it,
  so an abandoned read is never remembered as an answer or as a failure, and a failure of the work is
  logged. These are the requests to the Git host, the fetches of the remote, the check of what the
  installed Git supports, the background jobs of the documentation index and the timers of the
  account limits and of an open Session's telemetry.
- Reading files is not interrupted. Such a read ends at its next Git process or lock.

What fails in an abandoned read is not logged. The Runtime writes one `Slow request` line
(level `warn`) for a read that takes longer than 3 seconds, while it still runs and again when it is
answered, and for one whose client left after more than a second. The line has the pattern of the
route, times and counts: Git processes, waiting for the lock and for the Git host, what else ran when
the request arrived, and how busy the Runtime's thread was. It MUST NOT hold an identifier, an address, a
path, a branch name, a Git argument or any part of an answer. The same outcome of one route is
written once in 10 seconds, with the number of the lines left out.

## Startup

Startup is deterministic and fail-closed.

A resource that other capabilities depend on becomes reachable only after its startup has
succeeded. Partial startup MUST either be completed or unwound; the Runtime MUST NOT advertise
readiness while required dependencies are unavailable.

## Shutdown

Shutdown is an application lifecycle operation, not a collection of unrelated process signal
callbacks.

The Runtime MUST:

- stop accepting conflicting new work;
- signal cancellation to owned long-running operations;
- allow bounded graceful completion where the operation contract permits it;
- persist or terminalize state that cannot safely remain active;
- release listeners, servers, processes, streams, and timers;
- produce diagnostics for resources that fail to stop cleanly.

## Restart recovery

Persistent state MAY describe work whose live process disappeared during a crash or restart. On
boot, Runtime MUST reconcile durable state with what can actually be resumed before admitting
conflicting new work.

Recovery MUST NOT fabricate a live resource merely because a persisted record says "active".

Each operation/session interaction MUST be classified by its real recovery semantics:

- resumable from durable/provider identity;
- reconstructable from durable state;
- interrupted because the original live operation no longer exists.

Recovery MUST settle contradictions before new work that would conflict with them is admitted.

## Runtime state versus repository state

Operational state that exists only to coordinate local processes and recovery belongs to
the responsible capability's ignored workstation-local storage, not to Git-tracked
product/specification documents. The offline Engine owns Project Home Create/Close journals,
workspace bindings and Git recovery records under `.nevo/local/`; Runtime separately owns
its managed provider processes and Session/Turn execution state.

Repository state records durable product facts. Local operational storage records the
corresponding Engine or Runtime execution evidence required to reconcile local effects.
Neither capability may silently rewrite or infer the other's operation state.

## Trust boundary

Binding a local Runtime beyond loopback changes the trust boundary.

Authorization assumptions MUST be explicit and replaceable at the adapter boundary. "Reachable on
the network" MUST NOT silently mean "authenticated".
