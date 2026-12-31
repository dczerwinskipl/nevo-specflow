---
id: architecture.runtime.authorization
type: architecture
title: Runtime authorization
status: current
scope: specflow
areas:
  - runtime
  - server
  - security
  - configuration
read_when:
  - adding or changing a SpecFlow capability
  - changing Runtime role composition or scoped assignments
  - enforcing access to specs, sessions, or settings
  - exposing effective capabilities to the UI
summary: >
  SpecFlow authorization uses feature-owned resources and capabilities, Runtime-owned flat roles,
  subject role assignments with optional domain-neutral scopes, canonical user identities, and
  request-bound enforcement. The generic resolver remains unaware of SpecFlow hierarchy and transport concerns.
related:
  - docs.architecture-runtime-auth-readme
  - architecture.runtime.ownership-and-lifecycle
  - reference.configuration.authorization
  - reference.api.authorization
---

# Runtime authorization

## Boundary

Authentication answers who the effective user is. Authorization answers what that user may do with
a resource in a required scope.

Authorization does not depend on whether identity came from password authentication, OIDC, or
trusted local mode. Provider-specific identifiers are resolved to the canonical
`authentication.users` id before authorization runs.

The generic authorization core is `@nevo/authorization`. It does not know SpecFlow resource
names, Fastify, React, OIDC, configuration files, persistence, or any product-specific scope
hierarchy.

SpecFlow resource and capability declarations live in `@nevo/specflow-contracts`, so Runtime and
UI can consume the same resource vocabulary without either depending on the other.

Runtime owns application role composition, assignment loading, effective-subject resolution, HTTP
integration, and backend enforcement boundaries.

## Feature ownership and composition

Product features own the capabilities they expose. Specs declares `spec.*`, Sessions declares
`session.*`, Settings declares `settings.*`, Workspaces declares `workspace.*`, and Docs declares `docs.*`.

Auth does not import those feature definitions. The Runtime composition root creates feature modules,
collects their authorization resource definitions, defines the product role-to-capability policy, and injects
both the resource catalogue and role policy into Auth. Product features therefore do not depend on
global role names merely to expose their own capabilities.

Dependency direction is therefore:

```text
feature authorization resources
        ↓
Runtime composition
        ↓
Auth / Authorization evaluation
```

Product features may consume Auth's public request-authorization surface through
`features/auth/index.ts`. Auth must not depend back on product feature implementations.

## Model

Authorization has five distinct concepts:

- **subject** — the caller identity, currently `{ kind: "user", id }`;
- **resource** — the kind of object being authorized, such as `spec`, `session`, or `settings`;
- **capability** — an operation on that resource, such as `spec.view`;
- **role** — a SpecFlow-owned flat set of capabilities;
- **scope** — optional string dimensions limiting where a role assignment applies.

The current feature-owned resources are:

- `spec`: `spec.view`, `spec.create`, `spec.manage`, `spec.close-worktree`,
  `spec.close-specification`, `spec.start-session`, `spec.push-branch`, `spec.merge-change-request`,
  `spec.update-branch` (the branch update of a
  Specification from its integration branch, its conflict resolution with an agent, Continue,
  Abort and Recover; granted wherever `spec.manage` is). The update's reads need `spec.view`; a
  change needs `spec.update-branch` on every Specification of the checkout, and so does pulling the
  branch from the project's Git remote. Pushing it there needs `spec.push-branch` on every
  Specification of the checkout, also granted wherever `spec.manage` is, and so do creating a pull
  request of the branch and marking a draft as ready. Merging a pull request needs
  `spec.merge-change-request` on every Specification of the checkout, because it changes the
  integration branch for everybody ([ADR 0048](../../decisions/0048-what-the-git-host-merges.md)); all
  three also need `repository.view`. For a branch by its name, which belongs to no Specification, these
  three capabilities and `repository.view` are needed at `{projectId}`; `spec.merge-change-request` also
  closes a pull request there whose work the integration branch has. Pulling the local
  integration branch needs `project-git.integrate`, and so does moving the commits that only it has to a
  new branch, together with `repository.view` because the preview lists them ([ADR 0051](../../decisions/0051-repository-of-the-project.md)). A
  Specification Close that integrates needs
  `spec.close-specification` and `project-git.integrate`. Through a pull request these two also cover the
  merge of the archive and closing a pull request of the branch that is still open. The Runtime checks them
  again for the person who started or resumed the Close, before it pushes, opens or merges the archive and
  before it closes that pull request
  ([ADR 0050](../../decisions/0050-close-through-a-pull-request.md)). Resolve with agent also
  needs what a write Turn needs (`session.execute-write`, never Specification-scoped, with
  `spec.start-session` and `session.create` for a new Session or `session.manage` on a chosen one),
  and Stop agent & abort needs `session.manage` on the Session whose Turn it stops;
- `session`: `session.view`, `session.create`, `session.manage`, `session.delete`,
  `session.execute-write`, `session.view-provider-limits`;
- `settings`: `settings.view` (the [settings in use](../../../reference/api/settings.md), checked at
  the global scope `{}`, because they cover the whole server: a `{projectId}` grant does not admit them), `settings.manage` (no route uses it yet);
- `workspace`: `workspace.view` (the registered-workspace list, checked at the Runtime's project
  scope `{ projectId }`);
- `docs`: `docs.view` (the tree, documents and search of a registered workspace's documentation,
  checked at the project scope `{ projectId }`: a grant bounded to a Specification or a Session
  admits no project documentation). `docs.view` and `workspace.view` MUST be checked at the project
  scope, never in any scope;
- `repository`: `repository.view` (may read the project's committed content and history; granted
  to `developer` and `admin`, never to `viewer`). It MUST be checked at the project scope
  `{ projectId }` only, so a `{projectId, specId}`, `{specId}` or `{sessionId}` assignment never
  satisfies it. Today it lets a Specification's commit changes reads open every commit reachable
  from the Specification's branch, not only its agent attempt commits, and the range reads of the
  branch against its integration branch (#428 B4), which have no other route; all of them still
  require `spec.view` ([ADR 0039](../../decisions/0039-branch-commits-readable-with-repository-view.md)).
  It also lists the commits to push and to pull, and admits the pull requests of a Specification and
  their checks together with `spec.view` ([ADR 0046](../../decisions/0046-pull-requests-of-the-git-host.md)).
  Alone it admits the Repository of the project: the list of all branches, the open pull requests, and
  each branch by its name. The list leaves out the Specifications the caller may not view
  ([ADR 0051](../../decisions/0051-repository-of-the-project.md)).
  `repository.view-worktree` (read what the uncommitted files of a checkout hold, and the digests of
  their content in the readiness of a branch update) has the same roles and the same scope rule. It is
  checked together with `repository.view`, and with `spec.view` on every Specification of the checkout,
  because the files can be the work of any of them. The names and kinds of these files need only
  `spec.view`, and `canViewWorktree` beside them says whether the caller may read more
  ([ADR 0039](../../decisions/0039-branch-commits-readable-with-repository-view.md), point 8).
  `repository.fetch` (fetch from the project's Git
  remote) has the same roles and the same scope rule ([ADR 0044](../../decisions/0044-git-remote.md)).

There is intentionally no `spec.list` capability. A Specs collection endpoint requires the subject
to possess `spec.view` in at least one scope, then filters rows with target-specific `spec.view`
checks for each concrete Spec. A subject with no `spec.view` grant receives `403`; a subject with
some `spec.view` grant may legitimately receive `200` with an empty collection when none of the
visible Specs belong to the requested collection.

## Roles and assignments

Roles contain capabilities only. They never contain scope.

An assignment connects a canonical user id, one role, and an optional scope:

```text
subject + role + optional scope
```

Omitted scope is normalized to `{}`, and `{}` means global access for the capabilities granted
by that role.

A user may have multiple assignments. Effective capabilities are the union of capabilities from
all assignments whose scopes cover the required scope.

There is no role inheritance, deny rule, wildcard capability, or precedence model. Authorization is
monotonic: matching assignments can add capabilities but cannot subtract them.

## Scope coverage semantics

Scope matching is directional. The primitive is:

```text
scopeCovers(possessedScope, requiredScope)
```

A possessed scope covers a required scope when every dimension in the possessed scope exists in the
required scope with the same value.

Examples:

```text
possessed {}                         required { specId: S1 }                 -> allow
possessed { specId: S1 }             required { specId: S1 }                 -> allow
possessed { specId: S1 }             required {}                             -> deny
possessed { tenantId: T1 }           required { tenantId: T1, itemId: I1 }   -> allow
possessed { tenantId: T1, itemId:I1 } required { tenantId: T1 }              -> deny
```

The core treats scope keys as domain-neutral identifier segments. Keys use the same safe identifier
shape as authorization resource/action identifiers: letters, digits, `_`, and `-`, starting with a
letter or digit. SpecFlow currently defines no mandatory `projectId` or other parent chain. If future
product concepts introduce dimensions such as `workspaceId`, `tenantId`, or `specId`, they remain
data supplied to the same coverage rule.

Wildcard scope values are not part of the current model. Multiple bounded areas are represented by
multiple assignments.

## SpecFlow required scopes

The resolver stays hierarchy-free; SpecFlow features build their required scopes from trusted,
server-derived identity only. Route parameters, bodies, list filters and the UI are never a scope
source: a filter selects rows, it never grants.

### Specification scope

Every `spec.*` check (`spec.view`, `spec.manage`, `spec.start-session`, the close capabilities)
runs at `specScope(projectId, specId)` = `{projectId, specId}` (`features/specs/scope.ts`), with the
Runtime's own project. A `{projectId}` assignment therefore covers the project's Specifications and a
`{specId}` assignment still covers its own. A hand-built `{specId}` target would leave a
`{projectId}` assignment without any Specification and is not used.

`spec.start-session` permits only associating a new Session with that Specification. It implies no
Session capability and no Session capability implies it: starting a Session from Specification S
requires `spec.start-session` at `specScope(projectId, S)` **and** `session.create` at
`{projectId, specId: S}` (plus `session.execute-write` at `{projectId}` for a write-mode Session).
The provider catalogue read for that start (`GET /api/session-providers?specId=S`) requires the same
two checks, so a `{specId: S}` starter can choose its agent without any project-level grant.

### Session scope

Every Session check uses one builder, `sessionScope(identity, capability)`
(`features/sessions/scope.ts`), fed by the store-derived identity (the Session row joined with its
association). Session routes, SSE reauthorization, telemetry, the Session list and the Specification
and Task projections of Session references all use it.

| Capability                                                                         | Standalone Session       | Session associated with S        |
| ---------------------------------------------------------------------------------- | ------------------------ | -------------------------------- |
| `session.view`, `session.manage`, `session.delete`, `session.view-provider-limits` | `{projectId, sessionId}` | `{projectId, specId, sessionId}` |
| `session.create` (standalone `POST /api/sessions`, catalogue without context)      | `{projectId}`            | not applicable                   |
| `session.create` (from Specification S, its catalogue `?specId=S`)                 | not applicable           | `{projectId, specId}`            |
| `session.execute-write` (create in write mode)                                     | `{projectId}`            | `{projectId}`                    |
| `session.execute-write` (Turn start/respond in write mode)                         | `{projectId, sessionId}` | `{projectId, sessionId}`         |

**Execute-write exception.** `session.execute-write` never carries `specId`. A Turn of a
Specification's Session runs in that Specification's workspace (its worktree, or the primary
checkout) as `cwd`, but a native agent is not contained to its `cwd`: it can reach every
Specification and the project's own files, and its write claim is project-wide. A grant scoped to one
Specification must therefore never admit writes. The dimension is added only when an agent is really
confined to a Specification's worktree.

**What the two provider capabilities admit.** `session.execute-write` is required to create a
writing Session (`workspace-write` or `unrestricted`) and to start a Turn or deliver an interaction
response in a writing mode.
Denying a pending permission, cancelling and reconciling need only `session.manage`, so a user
without write authority can always stop or refuse writable work. `session.view-provider-limits`
gates provider account-limit telemetry: stored limit readings are hidden without it, and an explicit
telemetry refresh that includes the `limits` group requires it in addition to `session.manage`.
Without a Session (the agent picker, `GET /api/session-providers/limits`, and the check of a limit,
`POST /api/session-providers/{providerId}/limits/check`, `/allow` and `/withdraw`, which are refused without
it) it
is resolved at the scope of the start the limits are read for: `{projectId}`, or `{projectId, specId}` for a
Specification's Session.

Directional coverage then gives, for the capabilities the assigned role carries:

| Assignment scope   | Standalone Session | Associated Session of S | Start from S | Write execution   |
| ------------------ | ------------------ | ----------------------- | ------------ | ----------------- |
| `{}`               | yes                | yes                     | yes          | yes               |
| `{projectId: P}`   | yes                | yes                     | yes          | yes               |
| `{specId: S}`      | no                 | yes                     | yes          | no                |
| `{sessionId: sid}` | yes                | yes                     | no           | yes, that Session |

A Session's home Specification is immutable, so its scope never changes. There is no creator ACL.
Collection entries use `hasCapabilityInAnyScope`; its `withoutDimension` option answers whether the
subject holds the capability in a scope without a given dimension, which the Session list uses to
require a `specId` filter from callers whose `session.view` is only Specification-scoped
([Sessions API](../../../reference/api/sessions.md#session-list)).

## Request-bound authorization

Runtime installs authorization context at the Runtime Fastify composition root, resolves
authentication/session state once per request, and exposes:

```text
request.authz
```

`request.authz` provides the normal application API:

```text
can(...)
require(...)
hasCapabilityInAnyScope(...)
requireCapabilityInAnyScope(...)
resolveCapabilities(...)
filterByCapability(...)
withCapabilities(...)
```

Target-specific `can/require` always evaluate a concrete required scope. The any-scope pair answers
a different backend question: whether the subject possesses that capability in at least one scope.
It never widens a scoped grant into global access and is intended for collection-entry checks where
row visibility is enforced separately. Project-wide data, such as the workspace list and the
documentation reads, is not an any-scope check: it requires `workspace.view` or `docs.view` at the
project scope.

Product routes are registered normally at the Runtime composition root and do not receive cookie
names, `AuthenticationStore`, or session-resolution helpers. They are not nested inside the Auth feature just
to inherit authorization state.

`requireCapability(...)` is the standard Fastify pre-handler for route-known scopes. It verifies
that authentication access exists before invoking an async scope resolver, so unauthenticated
requests do not trigger domain/database work. When the trusted scope is only available after loading
domain data as part of the application operation, code uses the imperative
`request.authz.require(...)` escape hatch against that loaded entity.

## Capability projection

The generic resolver internally continues to use canonical capability ids such as `spec.view`.

HTTP/UI projection exposes action booleans for a concrete resource and scope. Projection types and
schemas live in `@nevo/specflow-contracts`, so Runtime and UI consume the same exact per-resource
action shape:

```json
{
  "view": true,
  "create": false,
  "manage": true
}
```

This is a projection of effective capabilities, not a security authority. Backend operations always
enforce their required capability independently.

`withCapabilities(value, targets)` can attach multiple named authorization targets to a product
read model. Target names belong to that read model rather than to the generic authorization model,
so the same resource may appear more than once at different scopes.

## Effective subject

Runtime derives authorization access from the authentication mode:

```text
runtime.authentication.mode=required
  authenticated session -> canonical session user

runtime.authentication.mode=none + localUserId
  -> canonical localUserId

runtime.authentication.mode=none + no localUserId
  -> access control disabled
```

Disabled access control is a Runtime integration rule. The generic resolver does not fabricate an
anonymous subject. Request authorization simply treats all registered capabilities for a requested
resource as effective.

## HTTP errors

Protected operations use:

```text
no effective subject                  -> 401 authentication_required
effective subject lacks capability    -> 403 forbidden
```

Capability discovery is different: a missing capability is represented by `false` in a successful
`200` response. The discovery endpoint is asking what the current subject may do; it is not itself
an operation requiring every reported capability.

Runtime maps authorization request errors through the server-owned HTTP error policy and uses
`Cache-Control: no-store`. The same Runtime boundary preserves status codes and response headers for
unrelated Fastify/domain errors; authorization does not define their fallback behavior.

## Trusted enforcement scope

The resolver treats a supplied required scope as data. It does not prove relationships between
domain identifiers.

For an existing resource, backend enforcement therefore constructs required scope from trusted
server-side/domain data whenever relationships matter. Route/body values may be used when they
already are the authoritative target dimensions; loading a domain entity first is the escape hatch
when they are not.

The capability-discovery endpoint accepts client-supplied scope because its result is advisory UI
data. That scope must never be reused as proof for a later privileged operation.

## Resource-definition invariant

The generic core validates resource definitions during composition.

For every resource:

- `actions` and `capabilities` contain the same keys;
- each capability id is the canonical `<resource>.<action>` id for its explicit action;
- role capabilities reference registered capabilities;
- assignments reference registered roles.

`can()` also fails fast when a supplied capability belongs to a different resource instead of
turning a caller error into an ordinary authorization denial.

## Current implementation boundary

The current foundation provides:

- generic directional scope coverage;
- SpecFlow resource/capability contracts;
- Runtime flat roles and optional scoped assignments;
- effective-subject resolution;
- request-bound authorization helpers;
- centralized 401/403 mapping;
- boolean capability discovery for UI use;
- in-memory collection filtering and named capability projection helpers;
- Specs Overview filtering through the request authorization facade.

Persistence-side grant resolution/query filtering remains a future extension. When required, it
should expose authorization scopes to a repository adapter rather than introduce persistence or SQL
knowledge into `@nevo/authorization`.
