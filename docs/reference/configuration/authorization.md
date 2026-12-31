---
id: reference.configuration.authorization
type: reference
title: Authorization configuration
status: current
scope: specflow
areas:
  - configuration
  - runtime
  - security
read_when:
  - configuring SpecFlow authorization assignments
  - checking valid roles or assignment scopes
  - diagnosing Runtime authorization startup failures
summary: >
  SpecFlow authorization assigns built-in roles to configured users. Assignment scope is optional,
  domain-neutral, and defaults to global access for the capabilities in the assigned role.
related:
  - architecture.runtime.authorization
  - reference.api.authorization
---

# Authorization configuration

Authorization policy is configuration under `runtime.authorization` in `.nevo/config.yaml`.

`.nevo/local/config.yaml` must not contain a `runtime.authorization` section. Runtime rejects a
local authorization section during config loading.

## Shape

The normal current configuration is global and does not need a scope:

```yaml
runtime:
  authorization:
    assignments:
      - userId: demo-user
        role: developer
```

Each assignment has:

- `userId`: canonical `runtime.authentication.users.<userId>` key;
- `role`: one of `viewer`, `developer`, `admin`;
- optional `scope`: non-empty string dimensions limiting where that role applies.

`userId` must exist in the configured `runtime.authentication.users` section. A user introduced
only by local config cannot be referenced by an authorization assignment.

## Scope

Omitted scope is equivalent to:

```yaml
scope: {}
```

and means global access for the capabilities in that role.

Scope keys are deliberately domain-neutral but must be safe identifier segments: letters, digits,
`_`, and `-`, starting with a letter or digit. This rejects prototype-sensitive or ambiguous object
keys. For example, if a future deployment introduces a workspace dimension:

```yaml
- userId: demo-user
  role: admin
  scope:
    workspaceId: W1
```

that assignment applies to required scopes inside `W1`, such as
`{ workspaceId: W1, specId: S1 }`, but it does not satisfy a global `{}` requirement.

Multiple bounded areas are represented by multiple assignments:

```yaml
- userId: demo-user
  role: admin
  scope:
    workspaceId: W1

- userId: demo-user
  role: admin
  scope:
    workspaceId: W2
```

SpecFlow does not currently impose a `projectId -> specId -> sessionId` scope hierarchy and does
not support wildcard scope values. Values must be non-empty strings.

The dimensions SpecFlow checks today: Specification capabilities at `{projectId, specId}`;
Session capabilities at `{projectId, sessionId}` for a standalone Session and
`{projectId, specId, sessionId}` for a Session associated with a Specification, except
`session.execute-write`, which never carries `specId`. Consequently:

- a `{projectId: P}` or global assignment covers every Specification and Session of the project;
- a `{specId: S}` assignment applies its role's Specification capabilities to S and its Session
  capabilities to the Sessions associated with S, but not to standalone Sessions or Sessions of
  another Specification, and never admits write-mode execution; for example a `developer` at
  `{specId: S}` starts read-only Sessions in S (reading the provider catalogue for S) and views,
  manages and deletes every Session of S, and a `viewer` there only views them;
- a `{sessionId}` assignment covers that one Session (a `developer` there reads the provider
  catalogue for it to steer its Turns) and cannot create another.

`repository.view` (read the project's repository content and history) is checked at
`{projectId}` only: a `{projectId: P}` or global `developer` or `admin` assignment opens the changes
of every commit of a Specification's branch and its comparison with the integration branch (View
branch changes, View incoming changes) and its pull requests with their checks
([ADR 0046](../../architecture/decisions/0046-pull-requests-of-the-git-host.md)), while a Specification- or Session-scoped assignment keeps
the attempt-only rule, its agent attempt commits, and compares nothing
([ADR 0039](../../architecture/decisions/0039-branch-commits-readable-with-repository-view.md)).
It also opens the list of all branches and open pull requests of the project, and every branch by its
name, without `spec.view`. The records of a
Specification (`specs/`) in the commits of a branch are files as any other, so a role with
project-wide `repository.view` and without `spec.view` on a Specification can read the records
committed on its branch, also before it is merged. Do not grant `repository.view` to somebody who
must not read them.
Pull requests are read with the Git host account of the computer that runs SpecFlow, not with one of
the reader: whoever has the capability sees what that account may read.
`repository.view` does not cover uncommitted files. `repository.view-worktree` (read their contents
and diffs) is separate, because they can hold local configuration, test data, secrets and the unfinished
work of others. It is checked at `{projectId}` only, together with `repository.view` and with `spec.view`
on every Specification that works in the same checkout. The files that `.nevoignore` and the built-in
rules for sensitive files hide stay hidden from everybody.
`repository.fetch` (fetch from the project's Git remote) is checked at `{projectId}` only as well
([ADR 0044](../../architecture/decisions/0044-git-remote.md)). `spec.push-branch` (push a
Specification's branch to that remote) and `spec.update-branch` (update it, and pull it from the
remote) are needed on every Specification of the checkout. `spec.push-branch` also lets create a pull
request of the branch and mark a draft as ready. `spec.merge-change-request` (merge a pull request of
the branch) is needed there as well, and is separate because it changes the integration branch for
everybody ([ADR 0048](../../architecture/decisions/0048-what-the-git-host-merges.md)).
A branch that belongs to no Specification can be pushed, pulled, updated, proposed and merged by its name with
the same three capabilities and `repository.view`, all at `{projectId}`. `spec.merge-change-request` also lets
close a pull request of such a branch when the integration branch has all of its work. An assignment for one Specification
only does not reach such a branch. The branch of an active Specification is refused there, whatever the
caller has. What the host
allows is decided by the rights of the same Git host account.
`project-git.integrate` (pull the local integration branch, and move the commits that only it has to a new
branch) is checked at `{projectId}`. The move and its preview also need `repository.view`, because they show
these commits ([ADR 0051](../../architecture/decisions/0051-repository-of-the-project.md)).

Two Session capabilities gate provider authority rather than Session access:
`session.execute-write` admits write-mode create, Turn start and interaction responses (denial,
cancel and reconcile need only `session.manage`), and `session.view-provider-limits` admits reading
and refreshing provider account-limit telemetry.

The exact rule is in [Runtime authorization](../../architecture/runtime/auth/authorization.md#specflow-required-scopes).

## Current roles

- `viewer`: `spec.view`, `session.view`, `workspace.view`, `docs.view`;
- `developer`: viewer capabilities plus `spec.create`, `spec.manage`, `spec.close-worktree`,
  `spec.close-specification`, `spec.start-session`, `spec.update-branch`, `spec.push-branch`,
  `spec.merge-change-request`,
  `session.create`, `session.manage`, `session.delete`, `session.execute-write`, `repository.view`,
  `repository.view-worktree`, `repository.fetch`;
- `admin`: developer capabilities plus `session.view-provider-limits`, `settings.view`,
  `settings.manage`, `project-git.integrate`, `project-git.close-workspace`.

Roles contain capabilities only. Scope belongs to the assignment, not to the role.

Capabilities are granular: none implies another. `spec.start-session` only permits associating a
new Session with a Specification; it grants no Session capability, and no Session capability
grants it.

There is no role inheritance, deny model, wildcard capability, or precedence rule in the
authorization resolver. Capabilities from matching assignments are unioned.

## Authentication mode interaction

`runtime.authentication.mode=required` uses the authenticated session user's canonical id.

`runtime.authentication.mode=none` with `runtime.authentication.localUserId` uses that canonical
configured user id.

`runtime.authentication.mode=none` without `runtime.authentication.localUserId` disables Runtime
access control rather than creating an anonymous zero-permission user.
